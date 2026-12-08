// The agent benchmark (plan 0074, issue #222; interview mode, plan 0109, issue #347): how
// far does an unattended agent get?
//
//   node scripts/agent-bench.ts [--brief <name>]         brief mode: the old prompt with a
//                                                         brief file and an env file
//   node scripts/agent-bench.ts --interview [--brief <name>]
//                                                         interview mode: one sentence, then
//                                                         a scripted owner answers
//   node scripts/agent-bench.ts --score <run-dir> [--static]
//                                                         score an earlier run folder again
//   node scripts/agent-bench.ts --select [changed|all|<case-id>...] [--keep]
//                                                         selection stage: one call for each
//                                                         case; see ./agent-bench/select.ts
//   node scripts/agent-bench.ts --wire [changed|all|<case-id>...] [--max <n>] [--keep]
//                                                         wiring stage: one task for each
//                                                         module; see ./agent-bench/wire.ts
//
// More options: `--agent claude|codex|"<command>"` (no default; asks in a terminal),
// `--runs <dir>` (default `~/.cache/saasaloy-bench`, never inside this repo), `--no-build`
// (use the CLI build on disk), `--static` (score only the lines that need no server).
//
// A brief is a folder under `scripts/agent-bench/briefs/`: `brief.md`, `env`,
// `expect.json` and `answers.md`. In brief mode the run copies `brief.md` in as
// `./product-brief.md` and `env` as `./env`, and sends `scripts/agent-bench/prompt.md`. In
// interview mode it copies nothing in: it sends `scripts/agent-bench/opening.md`, one
// sentence, and answers each question of `saasaloy-setup` from `answers.md`, one agent call
// per turn. `./agent-bench/interview.ts` says how a turn runs, how a reply is matched to an
// answer, and how the read-back and the end are found. `./agent-bench/agents/claude.ts`
// says what an agent command gets and must print.
//
// Where a run lives. `<runs>/<run-id>/` is the agent's folder, and `<runs>/<run-id>.out/`
// holds the transcript (`agent/call-NN.jsonl`), `interview.json`, `run.json`, the scorer's
// logs and `score.md`. Both sit outside this repo, so `cd ..` from the agent's folder never
// reaches it and the repo's CLAUDE.md, AGENTS.md and project skills never load. `saasaloy`
// on the agent's PATH is a copy of this worktree's CLI build, made with `pnpm deploy`, and
// `SAASALOY_REGISTRY_DIR` is a copy of `modules/`, both in `<run-id>.out/tools/`, so no
// path the agent sees points into the repo. The run measures unreleased changes to the CLI
// and to `modules/`. Nothing stops an agent with `bypassPermissions` reading any path it
// can guess; only a mount namespace would.
//
// Ports. A run takes its own block of ten ports from 10000 up, hashed from the run id and
// moved past any block with a listening port, as `pnpm dev:ports` picks a worktree's.
// `DEV_PORTS_BLOCK` in the agent's environment makes the project's `pnpm env:setup` and
// `pnpm dev:ports` write that block, so a run works while other dev servers hold 3000 to
// 4004. The scorer picks a free block again and starts the servers there.
//
// The environment. `GIT_CEILING_DIRECTORIES` stops git at the runs folder. `GITHUB_TOKEN`
// and `GH_TOKEN` are removed, so nothing the agent runs can push. The parent session's
// `CLAUDECODE*` variables are removed, so the agent does not run as a child of whatever
// session started the benchmark.
//
// The second agent. With the dev servers up, the scorer seeds a key for the spec's first
// entity and starts one more call of the same agent command, in an empty folder, with only
// the site's address and that key (`./agent-bench/second-agent.ts`). It must create one
// row and read it back through MCP. `./agent-bench/agent-use.ts` says how the key is
// seeded; `--score` asks for an agent again unless `--agent` or `--static` is set.
//
// The report. `score.md` starts with the brief, the mode, the revision, the turns, the
// time and the cost, then the bar table. The turns and the cost are the sum of what each
// agent call reported, or "unknown" when a call reported none. `release-preflight` reads
// these reports; see CONTRIBUTING.md, "The agent benchmark".
//
// On demand only, on a box with the agent's CLI and its credentials. Never in CI. It
// exits 0 when no bar line fails, 1 when one fails, and 2 when it cannot run. Every
// process it starts is stopped before it exits, including any server the agent left
// behind in its folder.
//
// Imports nothing but node: builtins and the files beside it. Node 24 strips the types.

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";

import {
  agentEnv,
  callAgent,
  callOf,
  installTools,
  stopOnSignal,
} from "./agent-bench/agent-call.ts";
import type { Agent } from "./agent-bench/agent-call.ts";
import {
  absolutePaths,
  formatHeader,
  isInside,
  parseArgs,
  pickBlock,
  runIdOf,
  selectAgent,
  totals,
} from "./agent-bench/harness.ts";
import type { Call, Mode, Options, RunRecord } from "./agent-bench/harness.ts";
import {
  newInterview,
  nextMessage,
  parseAnswers,
  readTurnOutput,
} from "./agent-bench/interview.ts";
import {
  describeProject,
  killStrays,
  portBusy,
  scoreRun,
} from "./agent-bench/score.ts";
import type { Exchange, Expect, InterviewRecord } from "./agent-bench/score.ts";
import { secondAgent } from "./agent-bench/second-agent.ts";
import { runSelectStage } from "./agent-bench/select.ts";
import { runWireStage } from "./agent-bench/wire.ts";

const root = resolve(import.meta.dirname, "..");
const benchDir = join(root, "scripts/agent-bench");
const MAX_TURNS = "400";
const MAX_CALLS = 40;
const AGENT_TIMEOUT_MS = 4 * 60 * 60_000;

function fatal(message: string): never {
  console.error(`agent-bench: ${message}`);
  process.exit(2);
}

function briefDir(name: string): string {
  const dir = join(benchDir, "briefs", name);
  if (!existsSync(join(dir, "expect.json"))) {
    fatal(`no brief folder at scripts/agent-bench/briefs/${name}`);
  }
  return dir;
}

function readExpect(brief: string): Expect & { status?: string } {
  return JSON.parse(
    readFileSync(join(briefDir(brief), "expect.json"), "utf-8")
  ) as Expect & { status?: string };
}

/** The ports a run or the scorer can take: the first block with no listening port. */
function freeBlock(seed: string): Promise<number> {
  return pickBlock(seed, portBusy);
}

async function score(
  runDir: string,
  options: {
    brief: string;
    mode: Mode;
    staticOnly: boolean;
    agent: string[];
    header?: string;
  }
): Promise<number> {
  const outDir = `${runDir.replace(/\/+$/, "")}.out`;
  const block = await freeBlock(`${runDir}#score`);
  const result = await scoreRun({
    runDir,
    outDir,
    expect: readExpect(options.brief),
    mode: options.mode,
    block,
    staticOnly: options.staticOnly,
    secondAgent: secondAgent({ command: options.agent, env: process.env }),
  });
  const report = [options.header, result.table].filter(Boolean).join("\n\n");
  writeFileSync(join(outDir, "score.md"), `${report}\n`);
  console.log(`\nProject: ${describeProject(runDir, result.project)}\n`);
  console.log(report);
  return result.results.some((r) => r.verdict === "FAIL") ? 1 : 0;
}

function gitText(args: string[]): string {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf-8" });
  return result.status === 0 ? result.stdout.trim() : "";
}

/** Runs the agent: one call in brief mode, the whole interview in interview mode. */
async function converse(
  agent: Agent,
  options: Options,
  outDir: string
): Promise<{ calls: Call[]; answers: number; end: string }> {
  const calls: Call[] = [];
  const exchanges: Exchange[] = [];
  const record = (
    end: string
  ): { calls: Call[]; answers: number; end: string } => {
    if (options.mode === "interview") {
      const interview: InterviewRecord = { exchanges, end };
      writeFileSync(
        join(outDir, "interview.json"),
        `${JSON.stringify(interview, null, 2)}\n`
      );
    }
    return { calls, answers: Math.max(0, calls.length - 1), end };
  };

  if (options.mode === "brief") {
    const prompt = readFileSync(join(benchDir, "prompt.md"), "utf-8").trim();
    const out = await callAgent(agent, 1, prompt);
    calls.push(callOf(1, out.code, readTurnOutput(out.stdout)));
    return record(
      out.timedOut
        ? "the agent timed out"
        : `the agent exited ${String(out.code)}`
    );
  }

  const answers = parseAnswers(
    readFileSync(join(briefDir(options.brief), "answers.md"), "utf-8")
  );
  const state = newInterview();
  let message = readFileSync(join(benchDir, "opening.md"), "utf-8").trim();
  let kind = "opening";
  let numbers: number[] = [];
  for (let turn = 1; turn <= MAX_CALLS; turn += 1) {
    const out = await callAgent(agent, turn, message);
    const output = readTurnOutput(out.stdout);
    calls.push(callOf(turn, out.code, output));
    exchanges.push({
      call: turn,
      kind,
      numbers,
      sent: message,
      reply: output.reply,
    });
    console.log(
      `agent-bench: call ${String(turn)} (${kind}${numbers.length > 0 ? ` ${numbers.join(", ")}` : ""}) exited ${String(out.code)}`
    );
    if (out.timedOut) {
      return record("the agent timed out");
    }
    if (out.code !== 0) {
      return record(
        `the agent exited ${String(out.code)} on call ${String(turn)}`
      );
    }
    if (kind === "read-back") {
      return record(`the build call exited 0 after the read-back`);
    }
    const step = nextMessage(state, output.reply, answers);
    if (step.kind === "stop" || step.message === undefined) {
      return record(step.reason ?? "the interview stopped");
    }
    message = step.message;
    kind = step.kind;
    numbers = step.numbers;
  }
  return record(`${String(MAX_CALLS)} agent calls with no end`);
}

/** The owner's agent choice, with built-in names expanded to adapter commands. */
async function agentCommand(options: Options): Promise<string[]> {
  try {
    const command = await selectAgent(options.agent, async () => {
      if (!process.stdin.isTTY || !process.stdout.isTTY) {
        fatal(
          "choose --agent claude or --agent codex; there is no default agent without a terminal"
        );
      }
      const input = createInterface({
        input: process.stdin,
        output: process.stdout,
      });
      const cancelled = new AbortController();
      input.once("close", () => {
        cancelled.abort();
      });
      input.once("SIGINT", () => {
        input.close();
      });
      try {
        return await input.question(
          "Which agent should run the benchmark? (claude/codex): ",
          { signal: cancelled.signal }
        );
      } finally {
        input.close();
      }
    });
    const [name, ...extra] = command;
    return absolutePaths(
      name === "claude" || name === "codex"
        ? [process.execPath, join(benchDir, "agents", `${name}.ts`), ...extra]
        : command,
      process.cwd(),
      existsSync
    );
  } catch (error) {
    return fatal(error instanceof Error ? error.message : String(error));
  }
}

/** Builds the local CLI unless `--no-build`, and stops when no build is on disk. */
function ensureCli(options: Options): void {
  if (options.build) {
    console.log("agent-bench: building the local CLI");
    const build = spawnSync("pnpm", ["--filter", "saasaloy", "build"], {
      cwd: root,
      stdio: "inherit",
    });
    if (build.status !== 0) {
      fatal("`pnpm --filter saasaloy build` failed");
    }
  }
  if (!existsSync(join(root, "packages/cli/dist/index.js"))) {
    fatal("no packages/cli/dist/index.js; run without --no-build");
  }
}

function refuseRunsInRepo(runs: string): void {
  if (isInside(root, runs)) {
    fatal(
      `--runs ${runs} is inside this repo; pick a folder outside it, so the agent cannot reach the repo with cd ..`
    );
  }
}

/** The selection stage: one agent call for each chosen case, in its own golden copy. */
async function runSelect(options: Options): Promise<number> {
  refuseRunsInRepo(options.runs);
  const command = await agentCommand(options);
  ensureCli(options);
  return runSelectStage({
    command,
    runs: options.runs,
    words: options.select ?? [],
    keep: options.keep,
  });
}

/** The wiring stage: one agent task for each chosen module, in its own golden copy. */
async function runWire(options: Options): Promise<number> {
  refuseRunsInRepo(options.runs);
  const command = await agentCommand(options);
  ensureCli(options);
  return runWireStage({
    command,
    runs: options.runs,
    words: options.wire ?? [],
    ...(options.max === undefined ? {} : { max: options.max }),
    keep: options.keep,
  });
}

async function runAgent(options: Options): Promise<number> {
  refuseRunsInRepo(options.runs);
  const dir = briefDir(options.brief);
  const expect = readExpect(options.brief);
  if (expect.status) {
    console.log(`agent-bench: brief ${options.brief} is a ${expect.status}`);
  }
  const command = await agentCommand(options);

  ensureCli(options);

  const runId = runIdOf(new Date());
  const runDir = join(options.runs, runId);
  const outDir = `${runDir}.out`;
  await mkdir(runDir, { recursive: true });
  stopOnSignal(runDir);
  await mkdir(join(outDir, "agent"), { recursive: true });
  await mkdir(join(outDir, "state"), { recursive: true });
  if (options.mode === "brief") {
    copyFileSync(join(dir, "brief.md"), join(runDir, "product-brief.md"));
    copyFileSync(join(dir, "env"), join(runDir, "env"));
  }
  const { bin, registry } = installTools(join(outDir, "tools"));
  const block = await freeBlock(runDir);

  const agent: Agent = {
    command,
    cwd: runDir,
    env: agentEnv(options.runs, bin, registry, {
      DEV_PORTS_BLOCK: String(block),
      AGENT_BENCH_SESSION: randomUUID(),
      AGENT_BENCH_STATE: join(outDir, "state"),
      AGENT_BENCH_MAX_TURNS: MAX_TURNS,
    }),
    transcripts: join(outDir, "agent"),
    stderr: join(outDir, "agent.stderr.log"),
    deadline: Date.now() + AGENT_TIMEOUT_MS,
  };

  console.log(
    `agent-bench: run ${runId}, ${options.mode} mode, brief ${options.brief}, block ${String(block)}, agent folder ${runDir}`
  );
  const started = Date.now();
  const talk = await converse(agent, options, outDir);
  const leftover = await killStrays(runDir);
  const minutes = Math.round((Date.now() - started) / 60_000);
  const sums = totals(talk.calls);
  const run: RunRecord = {
    runId,
    brief: options.brief,
    mode: options.mode,
    agent: command,
    revision: gitText(["rev-parse", "HEAD"]) || "unknown",
    tree: gitText(["status", "--porcelain"]) === "" ? "clean" : "dirty",
    block,
    minutes,
    calls: talk.calls,
    turns: sums.turns,
    costUsd: sums.costUsd,
    answers: talk.answers,
    end: talk.end,
  };
  writeFileSync(join(outDir, "run.json"), `${JSON.stringify(run, null, 2)}\n`);
  console.log(
    `agent-bench: ${talk.end}; ${String(minutes)} min, ${String(sums.turns)} turns, cost ${String(sums.costUsd)}`
  );
  if (leftover.length > 0) {
    console.error(`agent-bench: could not stop pid ${leftover.join(", ")}`);
  }

  const exit = await score(runDir, {
    brief: options.brief,
    mode: options.mode,
    staticOnly: options.staticOnly,
    agent: command,
    header: formatHeader(run),
  });
  const strays = await killStrays(runDir);
  if (strays.length > 0) {
    console.error(`agent-bench: still running: pid ${strays.join(", ")}`);
    return 2;
  }
  console.log(
    "\nagent-bench: no process the benchmark started is still running."
  );
  return exit;
}

/** Scores a run folder again, with the brief and mode its `run.json` records. */
async function rescore(options: Options): Promise<number> {
  const runDir = resolve(options.scoreDir ?? "");
  if (!existsSync(runDir)) {
    fatal(`no run folder at ${runDir}`);
  }
  stopOnSignal(runDir);
  const runFile = join(`${runDir.replace(/\/+$/, "")}.out`, "run.json");
  const run = existsSync(runFile)
    ? (JSON.parse(readFileSync(runFile, "utf-8")) as RunRecord)
    : undefined;
  const command = options.staticOnly ? [] : await agentCommand(options);
  const code = await score(runDir, {
    brief: run?.brief ?? options.brief,
    mode: run?.mode ?? options.mode,
    staticOnly: options.staticOnly,
    agent: command,
    header: [
      run ? formatHeader(run) : undefined,
      options.staticOnly ? undefined : `Scoring agent: ${command.join(" ")}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
  });
  const strays = await killStrays(runDir);
  if (strays.length > 0) {
    fatal(`could not stop pid ${strays.join(", ")}`);
  }
  return code;
}

const options = parseArgs(process.argv.slice(2));
if (options.unknown.length > 0) {
  fatal(
    `unknown option ${options.unknown.join(", ")}; see the comment at the top of scripts/agent-bench.ts`
  );
}
if (options.select !== undefined && options.wire !== undefined) {
  fatal("--select and --wire are two stages; run one at a time");
}
if (options.max !== undefined && options.wire === undefined) {
  fatal("--max limits --wire; it takes no effect alone");
}
try {
  let code: number;
  if (options.wire !== undefined) {
    code = await runWire(options);
  } else if (options.select !== undefined) {
    code = await runSelect(options);
  } else if (options.scoreDir === undefined) {
    code = await runAgent(options);
  } else {
    code = await rescore(options);
  }
  process.exit(code);
} catch (error) {
  fatal(error instanceof Error ? error.message : String(error));
}
