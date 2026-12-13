// The agent benchmark (plan 0074, issue #222; interview, plan 0109, issue #347; stages and
// the release run, plan 0134, issue #431): does an unattended agent that reads only a
// Saasaloy project find the right module for an owner's need, wire it in, and build an
// MVP from one sentence?
//
//   node scripts/agent-bench.ts --release [--keep]
//       what the bench gate calls for since the last tag, in one run and one report.md
//   node scripts/agent-bench.ts --select [changed|all|<case-id>...] [--keep]
//       selection stage: one call for each case; see ./agent-bench/select.ts
//   node scripts/agent-bench.ts --wire [changed|all|<case-id>...] [--max <n>] [--keep]
//       wiring stage: one task for each module; see ./agent-bench/wire.ts
//   node scripts/agent-bench.ts --interview [--brief <name>]
//       spine build: one sentence, then a scripted owner answers the interview; see
//       ./agent-bench/spine.ts
//   node scripts/agent-bench.ts --score <run-dir> [--static]
//       score an earlier spine run folder again
//
// More options: `--agent claude|codex|"<command>"` (no default; asks in a terminal),
// `--runs <dir>` (default `~/.cache/saasaloy-bench`, never inside this repo), `--no-build`
// (use the CLI build on disk), `--static` (score only the spine lines that need no
// server), `--keep` (keep each selection or wiring copy after it is scored).
//
// `--release` asks `./agent-bench/release.ts` what the gate in `./bench-gate.ts`
// calls for, the same answer the release preflight reads, so a release run never leaves
// the preflight's warning standing. It runs the selection and wiring stages at the same
// time, on one tools copy, one Postgres container and one golden base: selection starts
// no server, and the wiring stage staggers its own builds. The spine build runs after
// them, because its builds and the wiring builds would race for the inspector port that
// `CHECK_STAGGER_MS` in `./agent-bench/golden.ts` names. With nothing called for, it runs
// no agent and writes no report.
//
// A brief is a folder under `scripts/agent-bench/briefs/`: `expect.json` and `answers.md`.
// The spine build copies nothing in: it sends `scripts/agent-bench/opening.md`, one
// sentence, and answers each question of `saasaloy-setup` from `answers.md`, one agent
// call per turn. With no `--brief`, it takes the brief whose last spine result in
// `docs/research/` is the oldest, as `--release` does. `./agent-bench/interview.ts` says
// how a turn runs, how a reply is matched to an answer, and how the read-back and the end
// are found. `./agent-bench/agents/claude.ts` says what an agent command gets and must
// print.
//
// Where a run lives. `<runs>/<run-id>/` is the agent's folder, and `<runs>/<run-id>.out/`
// holds the transcript (`agent/call-NN.jsonl`), `interview.json`, `run.json`, the scorer's
// logs and `score.md`. A release run writes `<runs>/release-<run-id>.out/report.md` and
// leaves each stage's own folders beside it. All of them sit outside this repo, so `cd ..`
// from the agent's folder never reaches it and the repo's CLAUDE.md, AGENTS.md and project
// skills never load. `saasaloy` on the agent's PATH is a copy of this worktree's CLI build,
// made with `pnpm deploy`, and `SAASALOY_REGISTRY_DIR` is a copy of `modules/`, both in a
// `tools/` folder of the run, so no path the agent sees points into the repo. The run
// measures unreleased changes to the CLI and to `modules/`. Nothing stops an agent with
// `bypassPermissions` reading any path it can guess; only a mount namespace would.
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
// The second agent. With the dev servers up, the spine scorer seeds a key for the spec's
// first entity and starts one more call of the same agent command, in an empty folder,
// with only the site's address and that key (`./agent-bench/second-agent.ts`). It must
// create one row and read it back through MCP. `./agent-bench/agent-use.ts` says how the
// key is seeded; `--score` asks for an agent again unless `--agent` or `--static` is set.
//
// The reports. `score.md` starts with the brief, the mode, the revision, the turns, the
// time and the cost, then the bar table. The turns and the cost are the sum of what each
// agent call reported, or "unknown" when a call reported none. `report.md` holds a stage
// table with the time and cost of each stage, then each stage's own report.
// `release-preflight` reads these reports from `docs/research/`; see CONTRIBUTING.md, "The
// agent benchmark".
//
// On demand only, on a box with the agent's CLI and its credentials. Never in CI. It
// exits 0 when nothing fails, 1 when a case, a task or a bar line fails, and 2 when it
// cannot run. Every process it starts is stopped before it exits, including any server
// the agent left behind in its folder.
//
// Imports nothing but node: builtins and the files beside it. Node 24 strips the types.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";

import {
  callAgent,
  closeStage,
  installTools,
  openStage,
  stopOnSignal,
} from "./agent-bench/agent-call.ts";
import type { StageContext, StageOutcome } from "./agent-bench/agent-call.ts";
import {
  absolutePaths,
  formatHeader,
  isInside,
  parseArgs,
  pickBlock,
  runIdOf,
  selectAgent,
} from "./agent-bench/harness.ts";
import type { Options, RunRecord } from "./agent-bench/harness.ts";
import {
  formatReleaseReport,
  readBenchNeeds,
  readSpineBrief,
} from "./agent-bench/release.ts";
import type { StageRow } from "./agent-bench/release.ts";
import {
  describeProject,
  killStrays,
  portBusy,
  scoreRun,
} from "./agent-bench/score.ts";
import type { Expect, LineResult } from "./agent-bench/score.ts";
import { secondAgent } from "./agent-bench/second-agent.ts";
import { runSelectStage } from "./agent-bench/select.ts";
import { runSpineStage } from "./agent-bench/spine.ts";
import type { SpineDeps } from "./agent-bench/spine.ts";
import { runWireStage, WIRE_MAX } from "./agent-bench/wire.ts";

const root = resolve(import.meta.dirname, "..");
const benchDir = join(root, "scripts/agent-bench");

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
    staticOnly: boolean;
    agent: string[];
    header?: string;
  }
): Promise<{ code: number; report: string; results: LineResult[] }> {
  const outDir = `${runDir.replace(/\/+$/, "")}.out`;
  const block = await freeBlock(`${runDir}#score`);
  const result = await scoreRun({
    runDir,
    outDir,
    expect: readExpect(options.brief),
    block,
    staticOnly: options.staticOnly,
    secondAgent: secondAgent({ command: options.agent, env: process.env }),
  });
  const report = [options.header, result.table].filter(Boolean).join("\n\n");
  writeFileSync(join(outDir, "score.md"), `${report}\n`);
  console.log(`\nProject: ${describeProject(runDir, result.project)}\n`);
  console.log(report);
  return {
    code: result.results.some((r) => r.verdict === "FAIL") ? 1 : 0,
    report,
    results: result.results,
  };
}

function gitText(args: string[]): string {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf-8" });
  return result.status === 0 ? result.stdout.trim() : "";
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
  const outcome = await runSelectStage({
    command,
    runs: options.runs,
    words: options.select ?? [],
    keep: options.keep,
  });
  return outcome.code;
}

/** The wiring stage: one agent task for each chosen module, in its own golden copy. */
async function runWire(options: Options): Promise<number> {
  refuseRunsInRepo(options.runs);
  const command = await agentCommand(options);
  ensureCli(options);
  const outcome = await runWireStage({
    command,
    runs: options.runs,
    words: options.wire ?? [],
    ...(options.max === undefined ? {} : { max: options.max }),
    keep: options.keep,
  });
  return outcome.code;
}

/** The spine stage's world: the agent call, the scorer and the process clean-up. */
function spineDeps(
  options: Options,
  command: string[],
  brief: string
): SpineDeps {
  return {
    installTools,
    freeBlock,
    call: callAgent,
    score: (runDir, header) =>
      score(runDir, {
        brief,
        staticOnly: options.staticOnly,
        agent: command,
        header,
      }),
    killStrays,
    stopOnSignal,
  };
}

/** The brief `--brief` names, or the one the rotation picks. */
function interviewBrief(options: Options): string {
  const brief = options.brief ?? readSpineBrief(root);
  if (brief === undefined) {
    fatal("no brief folder under scripts/agent-bench/briefs/");
  }
  return brief;
}

/** `--interview`: one spine build. */
async function runInterview(options: Options): Promise<number> {
  refuseRunsInRepo(options.runs);
  const brief = interviewBrief(options);
  const expect = readExpect(brief);
  if (expect.status) {
    console.log(`agent-bench: brief ${brief} is a ${expect.status}`);
  }
  const command = await agentCommand(options);
  ensureCli(options);
  const outcome = await runSpineStage({
    command,
    runs: options.runs,
    brief,
    deps: spineDeps(options, command, brief),
  });
  return outcome.code;
}

function notRun(stage: StageRow["stage"]): StageRow {
  return {
    stage,
    ran: "not called for",
    result: "-",
    minutes: 0,
    costUsd: 0,
    report: "",
  };
}

function stageRow(
  stage: StageRow["stage"],
  outcome: StageOutcome | undefined
): StageRow {
  return outcome === undefined
    ? notRun(stage)
    : {
        stage,
        ran: outcome.ran,
        result: outcome.result,
        minutes: outcome.minutes,
        costUsd: outcome.costUsd,
        report: outcome.report,
      };
}

/** `--release`: every stage the bench gate calls for, and one `report.md`. */
async function runRelease(options: Options): Promise<number> {
  refuseRunsInRepo(options.runs);
  const needs = readBenchNeeds(root);
  const brief = needs.spine.length > 0 ? interviewBrief(options) : undefined;
  const waiting = needs.wire.filter((need) => need.waiting).length;
  console.log(
    [
      `agent-bench: since ${needs.since} the bench gate calls for`,
      `  selection: ${String(needs.select.length)} case(s)`,
      `  wiring: ${String(needs.wire.length - waiting)} module(s), ${String(waiting)} waiting`,
      `  spine: ${brief ?? "none"}`,
    ].join("\n")
  );
  if (
    needs.select.length === 0 &&
    needs.wire.length === 0 &&
    brief === undefined
  ) {
    console.log("agent-bench: nothing to run; no report written.");
    return 0;
  }
  const command = await agentCommand(options);
  ensureCli(options);

  const runId = `release-${runIdOf(new Date())}`;
  const out = join(options.runs, `${runId}.out`);
  await mkdir(out, { recursive: true });
  const started = Date.now();
  let tools: StageContext["tools"] | undefined;
  let select: StageOutcome | undefined;
  let wire: StageOutcome | undefined;
  if (needs.select.length > 0 || needs.wire.length > 0) {
    const context = await openStage(options.runs, join(out, "tools"));
    tools = context.tools;
    try {
      const jobs: Promise<{ wire: boolean; outcome: StageOutcome }>[] = [];
      if (needs.select.length > 0) {
        jobs.push(
          runSelectStage({
            command,
            runs: options.runs,
            words: ["changed"],
            keep: options.keep,
            context,
          }).then((outcome) => ({ wire: false, outcome }))
        );
      }
      if (needs.wire.length > 0) {
        jobs.push(
          runWireStage({
            command,
            runs: options.runs,
            words: ["changed"],
            max: WIRE_MAX,
            keep: options.keep,
            context,
          }).then((outcome) => ({ wire: true, outcome }))
        );
      }
      // Settle both before the server stops, so a throw in one stage never pulls the
      // database from under the other.
      for (const entry of await Promise.allSettled(jobs)) {
        if (entry.status === "rejected") {
          throw entry.reason;
        }
        if (entry.value.wire) {
          wire = entry.value.outcome;
        } else {
          select = entry.value.outcome;
        }
      }
    } finally {
      closeStage(context);
    }
  }

  let spine: StageOutcome | undefined;
  if (brief !== undefined) {
    spine = await runSpineStage({
      command,
      runs: options.runs,
      brief,
      ...(tools === undefined ? {} : { tools }),
      deps: spineDeps(options, command, brief),
    });
  }

  const report = formatReleaseReport(
    {
      revision: gitText(["rev-parse", "HEAD"]) || "unknown",
      tree: gitText(["status", "--porcelain"]) === "" ? "clean" : "dirty",
      run: runId,
      agent: command,
      since: needs.since,
      minutes: Math.round((Date.now() - started) / 60_000),
    },
    [
      stageRow("selection", select),
      stageRow("wiring", wire),
      stageRow("spine", spine),
    ]
  );
  const file = join(out, "report.md");
  writeFileSync(file, `${report}\n`);
  console.log(
    [
      "",
      report,
      "",
      `agent-bench: report at ${file}`,
      "agent-bench: copy it into docs/research/ as NNNN-research-agent-bench-<slug>-YYYY-MM-DD.md for the release preflight.",
    ].join("\n")
  );
  return Math.max(select?.code ?? 0, wire?.code ?? 0, spine?.code ?? 0);
}

/** Scores a run folder again, with the brief its `run.json` records. */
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
  const brief = run?.brief ?? options.brief;
  if (brief === undefined) {
    fatal(`no run.json beside ${runDir}; name its brief with --brief <name>`);
  }
  const command = options.staticOnly ? [] : await agentCommand(options);
  const { code } = await score(runDir, {
    brief,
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
const chosen = [
  options.release ? "--release" : undefined,
  options.select === undefined ? undefined : "--select",
  options.wire === undefined ? undefined : "--wire",
  options.interview ? "--interview" : undefined,
  options.scoreDir === undefined ? undefined : "--score",
].filter((flag) => flag !== undefined);
if (
  options.brief !== undefined &&
  !options.interview &&
  options.scoreDir === undefined
) {
  fatal("--brief names the interview's brief; add --interview");
}
if (chosen.length === 0) {
  fatal(
    "choose what to run: --release, --select, --wire, --interview or --score <run-dir>"
  );
}
if (chosen.length > 1) {
  fatal(`${chosen.join(" and ")} are separate runs; choose one`);
}
if (options.max !== undefined && options.wire === undefined) {
  fatal("--max limits --wire; it takes no effect alone");
}
try {
  let code: number;
  if (options.release) {
    code = await runRelease(options);
  } else if (options.wire !== undefined) {
    code = await runWire(options);
  } else if (options.select !== undefined) {
    code = await runSelect(options);
  } else if (options.interview) {
    code = await runInterview(options);
  } else {
    code = await rescore(options);
  }
  process.exit(code);
} catch (error) {
  fatal(error instanceof Error ? error.message : String(error));
}
