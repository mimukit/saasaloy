// The spine stage of the agent benchmark (plan 0109, issue #347): one interview build of a
// brief, one agent call per turn, then the score.
//
//   node scripts/agent-bench.ts --interview [--brief <name>]
//
// How the interview ends. The run stops at the first of: the call timed out, the call
// exited non-zero, the build call after the read-back exited 0, the scripted owner stopped
// (`./interview.ts`), or `MAX_CALLS` calls with no end. The run is scored whatever the end.
//
// Where a run lives. `<runs>/<run-id>/` is the agent's folder, and `<runs>/<run-id>.out/`
// holds the transcript (`agent/call-NN.jsonl`), `interview.json`, `run.json` and what the
// scorer writes, `score.md` among it.
//
// Imports node: builtins and the scripts beside it. Node 24 strips the types.

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { agentEnv, callOf } from "./agent-call.ts";
import type { Agent, AgentOutput, StageOutcome } from "./agent-call.ts";
import { formatHeader, runIdOf, totals } from "./harness.ts";
import type { Call, RunRecord } from "./harness.ts";
import {
  newInterview,
  nextMessage,
  parseAnswers,
  readTurnOutput,
} from "./interview.ts";
import { barVerdict, MVP_BAR } from "./score.ts";
import type { Exchange, InterviewRecord, LineResult } from "./score.ts";

const root = resolve(import.meta.dirname, "../..");
const MAX_TURNS = "400";
export const MAX_CALLS = 40;
const AGENT_TIMEOUT_MS = 4 * 60 * 60_000;

/** What the spine stage needs from the world, so a test can run it with no agent or CLI. */
export interface SpineDeps {
  /** Copy the CLI and the registry into `toolsDir`; skipped when the caller passes tools. */
  installTools: (toolsDir: string) => { bin: string; registry: string };
  /** The first port block with no listening port. */
  freeBlock: (seed: string) => Promise<number>;
  /** Run one agent call with `message` on stdin. */
  call: (agent: Agent, turn: number, message: string) => Promise<AgentOutput>;
  /** Score the run folder and write `score.md`; `header` starts the report. */
  score: (
    runDir: string,
    header: string
  ) => Promise<{ report: string; results: readonly LineResult[] }>;
  /** Stop every process left in `dir`; returns the pids still running. */
  killStrays: (dir: string) => Promise<number[]>;
  /** Stop the run's processes when the benchmark is interrupted. */
  stopOnSignal: (runDir: string) => void;
}

function gitText(args: string[]): string {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf-8" });
  return result.status === 0 ? result.stdout.trim() : "";
}

/** Runs the whole interview, one agent call per turn, and records it. */
async function converse(input: {
  agent: Agent;
  brief: string;
  outDir: string;
  call: SpineDeps["call"];
}): Promise<{ calls: Call[]; answers: number; end: string }> {
  const calls: Call[] = [];
  const exchanges: Exchange[] = [];
  const record = async (
    end: string
  ): Promise<{ calls: Call[]; answers: number; end: string }> => {
    const interview: InterviewRecord = { exchanges, end };
    await writeFile(
      join(input.outDir, "interview.json"),
      `${JSON.stringify(interview, null, 2)}\n`
    );
    return { calls, answers: Math.max(0, calls.length - 1), end };
  };

  const answers = parseAnswers(
    readFileSync(
      join(import.meta.dirname, "briefs", input.brief, "answers.md"),
      "utf-8"
    )
  );
  const state = newInterview();
  let message = readFileSync(
    join(import.meta.dirname, "opening.md"),
    "utf-8"
  ).trim();
  let kind = "opening";
  let numbers: number[] = [];
  for (let turn = 1; turn <= MAX_CALLS; turn += 1) {
    const out = await input.call(input.agent, turn, message);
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

/**
 * The FAIL lines the score report holds: each failed bar line writes its table row and
 * its stop point. The bench gate lists each FAIL line of a report as a problem, so the
 * release report counts the same lines.
 */
export function spineFails(results: readonly LineResult[]): number {
  return (
    MVP_BAR.filter((line) => barVerdict(results, line.id) === "FAIL").length * 2
  );
}

/**
 * One spine build of `brief`, scored, as `--interview` and `--release` run it. `command`
 * is the agent command, already resolved; `tools` reuses a tools copy a release run made.
 * The code is 2 when a process outlived the run.
 */
export async function runSpineStage(input: {
  command: string[];
  runs: string;
  brief: string;
  tools?: { bin: string; registry: string };
  deps: SpineDeps;
}): Promise<StageOutcome> {
  const { command, brief, deps } = input;
  const started = Date.now();
  const runId = runIdOf(new Date());
  const runDir = join(input.runs, runId);
  const outDir = `${runDir}.out`;
  await mkdir(runDir, { recursive: true });
  deps.stopOnSignal(runDir);
  await mkdir(join(outDir, "agent"), { recursive: true });
  await mkdir(join(outDir, "state"), { recursive: true });
  const { bin, registry } =
    input.tools ?? deps.installTools(join(outDir, "tools"));
  const block = await deps.freeBlock(runDir);

  const agent: Agent = {
    command,
    cwd: runDir,
    env: agentEnv(input.runs, bin, registry, {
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
    `agent-bench: run ${runId}, interview, brief ${brief}, block ${String(block)}, agent folder ${runDir}`
  );
  const talkStarted = Date.now();
  const talk = await converse({ agent, brief, outDir, call: deps.call });
  const leftover = await deps.killStrays(runDir);
  const minutes = Math.round((Date.now() - talkStarted) / 60_000);
  const sums = totals(talk.calls);
  const run: RunRecord = {
    runId,
    brief,
    mode: "interview",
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
  await writeFile(
    join(outDir, "run.json"),
    `${JSON.stringify(run, null, 2)}\n`
  );
  console.log(
    `agent-bench: ${talk.end}; ${String(minutes)} min, ${String(sums.turns)} turns, cost ${String(sums.costUsd)}`
  );
  if (leftover.length > 0) {
    console.error(`agent-bench: could not stop pid ${leftover.join(", ")}`);
  }

  const scored = await deps.score(runDir, formatHeader(run));
  const fails = spineFails(scored.results);
  const strays = await deps.killStrays(runDir);
  if (strays.length > 0) {
    console.error(`agent-bench: still running: pid ${strays.join(", ")}`);
  } else {
    console.log(
      "\nagent-bench: no process the benchmark started is still running."
    );
  }
  const failed = scored.results.some((result) => result.verdict === "FAIL");
  return {
    code: strays.length > 0 ? 2 : failed ? 1 : 0,
    report: scored.report,
    reportFile: join(outDir, "score.md"),
    minutes: Math.round((Date.now() - started) / 60_000),
    costUsd: sums.costUsd,
    ran: `${brief}, interview`,
    result: `${String(fails)} FAIL line(s)`,
  };
}
