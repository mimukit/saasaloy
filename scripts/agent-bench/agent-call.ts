// How every stage of the agent benchmark starts an agent: the tools copy outside the repo,
// the agent's environment, one agent call, and the clean-up on a signal. The spine build
// in `../agent-bench.ts` and the selection and wiring stages share them, and `--release`
// shares one tools copy, one Postgres container and one golden base across its stages.
//
// Imports node: builtins and the files beside it. Node 24 strips the types.

import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { join, resolve } from "node:path";

import { ensureBase, startServer, stopServer } from "./golden.ts";
import type { Base, Server } from "./golden.ts";
import { cleanEnv, runnerShim } from "./harness.ts";
import type { Call } from "./harness.ts";
import {
  killGroup,
  killStrays,
  stopAllGroups,
  trackGroup,
  untrackGroup,
} from "./score.ts";

const root = resolve(import.meta.dirname, "../..");

/**
 * Stops every process group the benchmark started, and every process left in the run
 * folder, when the benchmark is interrupted. Every child is detached, so a Ctrl-C or a
 * dropped SSH session (SIGHUP) reaches only this process, never the agent or a server.
 */
export function stopOnSignal(runDir: string): void {
  const stop = () => {
    stopAllGroups();
    void killStrays(runDir).then(() => process.exit(130));
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, stop);
  }
}

/** The agent's environment: no session or push variables, the tools first on PATH. */
export function agentEnv(
  runs: string,
  bin: string,
  registry: string,
  extra: Record<string, string>
): NodeJS.ProcessEnv {
  return {
    ...cleanEnv(process.env),
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    SAASALOY_REGISTRY_DIR: registry,
    GIT_CEILING_DIRECTORIES: runs,
    ...extra,
  };
}

/**
 * The tools the agent sees, outside the repo: a deployed copy of the CLI with its own
 * `node_modules`, a copy of `modules/` as the registry, and a `saasaloy` shim on PATH,
 * with `npx`, `pnpx` and `pnpm` shims that send a `saasaloy@<version>` call to it.
 * Throws when the deploy fails.
 */
export function installTools(toolsDir: string): {
  bin: string;
  registry: string;
} {
  const cliDir = join(toolsDir, "cli");
  const deploy = spawnSync(
    "pnpm",
    ["--filter", "saasaloy", "deploy", "--prod", "--prefer-offline", cliDir],
    { cwd: root, encoding: "utf-8" }
  );
  if (deploy.status !== 0) {
    throw new Error(
      `\`pnpm --filter saasaloy deploy\` failed:\n${deploy.stderr || deploy.stdout}`
    );
  }
  const registry = join(toolsDir, "registry");
  cpSync(join(root, "modules"), registry, {
    recursive: true,
    filter: (source) => !source.split("/").includes("node_modules"),
  });
  const bin = join(toolsDir, "bin");
  mkdirSync(bin, { recursive: true });
  const shim = join(bin, "saasaloy");
  writeFileSync(
    shim,
    `#!/usr/bin/env sh\nexec env SAASALOY_REGISTRY_DIR="${registry}" node "${join(cliDir, "dist", "index.js")}" "$@"\n`
  );
  chmodSync(shim, 0o755);
  // `llms.txt` says `npx saasaloy@latest init`, which would fetch the last release from
  // npm. These shims send that call, and `pnpx`/`pnpm dlx`, to the shim above.
  for (const runner of ["npx", "pnpx", "pnpm"] as const) {
    const real = spawnSync("sh", ["-c", `command -v ${runner}`], {
      encoding: "utf-8",
    }).stdout.trim();
    if (real === "") {
      continue;
    }
    const path = join(bin, runner);
    writeFileSync(path, runnerShim(runner, shim, real));
    chmodSync(path, 0o755);
  }
  return { bin, registry };
}

export interface Agent {
  command: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  transcripts: string;
  stderr: string;
  deadline: number;
}

export interface AgentOutput {
  code: number | null;
  stdout: string;
  timedOut: boolean;
}

/** Runs one agent call with `message` on stdin, its stdout in the call's transcript. */
export async function callAgent(
  agent: Agent,
  turn: number,
  message: string
): Promise<AgentOutput> {
  const name = `call-${String(turn).padStart(2, "0")}.jsonl`;
  const transcriptPath = join(agent.transcripts, name);
  const transcript = await open(transcriptPath, "w");
  const stderr = await open(agent.stderr, "a");
  const [command = "", ...args] = agent.command;
  const child = spawn(command, args, {
    cwd: agent.cwd,
    env: { ...agent.env, AGENT_BENCH_TURN: String(turn) },
    detached: true,
    stdio: ["pipe", transcript.fd, stderr.fd],
  });
  trackGroup(child.pid);
  child.stdin?.on("error", () => {
    // The agent exited before it read its message; the exit code says why.
  });
  child.stdin?.end(message);
  let timedOut = false;
  const timer = setTimeout(
    () => {
      timedOut = true;
      killGroup(child.pid);
    },
    Math.max(1000, agent.deadline - Date.now())
  );
  const code = await new Promise<number | null>((done) => {
    child.on("error", () => {
      done(null);
    });
    child.on("exit", (exitCode) => {
      done(exitCode);
    });
  });
  clearTimeout(timer);
  killGroup(child.pid, "SIGKILL");
  untrackGroup(child.pid);
  await transcript.close();
  await stderr.close();
  return { code, stdout: readFileSync(transcriptPath, "utf-8"), timedOut };
}

/** One agent call's record for `run.json`, with only the numbers it reported. */
export function callOf(
  turn: number,
  code: number | null,
  output: { numTurns?: number; costUsd?: number; subtype?: string }
): Call {
  const call: Call = { turn, code };
  if (output.numTurns !== undefined) {
    call.numTurns = output.numTurns;
  }
  if (output.costUsd !== undefined) {
    call.costUsd = output.costUsd;
  }
  if (output.subtype !== undefined) {
    call.subtype = output.subtype;
  }
  return call;
}

/** What a selection or wiring stage needs before its first copy. */
export interface StageContext {
  tools: { bin: string; registry: string };
  server: Server;
  base: Base;
}

/**
 * Installs the tools, starts one Postgres container and builds or reuses the golden base.
 * The caller stops the server with `closeStage`, also when a later step throws.
 */
export async function openStage(
  runs: string,
  toolsDir: string
): Promise<StageContext> {
  const tools = installTools(toolsDir);
  const server = await startServer();
  try {
    return { tools, server, base: await ensureBase(runs, server) };
  } catch (error) {
    stopServer(server);
    throw error;
  }
}

export function closeStage(context: StageContext): void {
  stopServer(context.server);
}

/** What a stage hands back to `--release` for its report. */
export interface StageOutcome {
  /** 0 when nothing failed, 1 when something did. */
  code: number;
  /** The stage's own report, as written to its out folder. */
  report: string;
  reportFile: string;
  minutes: number;
  costUsd: number | "unknown";
  /** What ran, such as `12 case(s)`. */
  ran: string;
  /** The verdict counts, such as `11 PASS, 1 FAIL`. */
  result: string;
}

/** The sum of the costs, or "unknown" when one is unknown; 0 when nothing ran. */
export function stageCost(
  costs: readonly (number | "unknown")[]
): number | "unknown" {
  let sum = 0;
  for (const cost of costs) {
    if (cost === "unknown") {
      return "unknown";
    }
    sum += cost;
  }
  return Math.round(sum * 100) / 100;
}
