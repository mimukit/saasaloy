// The selection stage of the agent benchmark (issue #431): for each chosen case, one agent
// call in its own copy of the golden base, asked which modules and env keys an owner's
// need takes. It tests discovery the way an owner's agent meets it: the project's own
// AGENTS.md and skills, `saasaloy` on PATH, and no hint to use it.
//
//   node scripts/agent-bench.ts --select [changed|all|<case-id>...] [--keep]
//
// Which cases run. `changed`, the default, takes the cases whose expected modules had an
// agent-facing change since the last tag (`./changes.ts`), or every case when a discovery
// file in `SELECT_ALL_PATHS` changed. `all` takes every case, and case ids take those.
//
// How a case is scored. The reply must end with one `MODULES:` line and one `ENV:` line.
// PASS needs all of:
//   - the named modules equal the case's `modules`, after a golden-base module the case
//     does not expect is dropped from the answer, since the copy already holds it, and a
//     module in the case's `allowed` is dropped too;
//   - the named env keys include the case's `env`;
//   - the copy's git tree is as it was before the call: same HEAD, same `git status`.
//
// Where a run lives. `<runs>/select-<run-id>/<case-id>/` is a case's copy, deleted after
// scoring unless `--keep` is set. `<runs>/select-<run-id>.out/` holds the tools, each
// case's transcript and state under `<case-id>/`, `select.json` and `select.md`. One
// Postgres container serves every copy and stops when the stage ends or is interrupted.
//
// `select.md` is a header and one table row per case:
// `| <case-id> | <why> | PASS/FAIL | <detail> | <turns> | <cost> |`. `parseSelectReport`
// reads it back, and a FAIL row matches `| FAIL |` as the bench gate expects.
//
// Imports node: builtins and the scripts beside it. Node 24 strips the types.

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { MVP_MODULES } from "../scaffold-check.ts";
import {
  agentEnv,
  callAgent,
  callOf,
  closeStage,
  openStage,
  stageCost,
  stopOnSignal,
} from "./agent-call.ts";
import type { AgentOutput, StageContext, StageOutcome } from "./agent-call.ts";
import { loadCases, loadModules } from "./cases.ts";
import type { Case } from "./cases.ts";
import { readChangeSet } from "./changes.ts";
import type { ChangeSet } from "./changes.ts";
import { makeCopy } from "./golden.ts";
import { runIdOf, totals } from "./harness.ts";
import { readTurnOutput } from "./interview.ts";
import { killStrays } from "./score.ts";

const root = resolve(import.meta.dirname, "../..");

/** Agent calls at once: the box has 6 cores, and a selection call starts no server. */
export const SELECT_CONCURRENCY = 6;

/** One selection call's limit; a call that reaches it is a FAIL. */
export const SELECT_TIMEOUT_MS = 15 * 60_000;

/** The agent's own turn cap for one selection call. */
export const SELECT_MAX_TURNS = "100";

export const PROMPT_FILE = join(import.meta.dirname, "select-prompt.md");

/** A case chosen to run, and why it was chosen. */
export interface Selected {
  testCase: Case;
  why: string;
}

export type Verdict = "PASS" | "FAIL";

export interface CaseResult {
  id: string;
  why: string;
  verdict: Verdict;
  /** Why a case failed, or what it named when it passed. */
  detail: string;
  turns: number | "unknown";
  costUsd: number | "unknown";
}

/**
 * The cases `--select` takes, each with its reason: `changed` (also for no word), `all`,
 * or case ids. `changes` is called only for `changed`. Throws on an unknown id, or on
 * `changed` or `all` mixed with other words.
 */
export function selectCases(
  words: readonly string[],
  cases: readonly Case[],
  changes: () => ChangeSet
): Selected[] {
  const mode = words.length === 0 ? "changed" : words[0];
  if ((mode === "changed" || mode === "all") && words.length > 1) {
    throw new Error(`--select ${mode} takes no other word`);
  }
  if (mode === "all") {
    return cases.map((testCase) => ({ testCase, why: "all" }));
  }
  if (mode === "changed") {
    const set = changes();
    const [first, ...more] = set.selectAll;
    if (first !== undefined) {
      const why = `select-all path: ${first}${more.length > 0 ? ` (+${String(more.length)} more)` : ""}`;
      return cases.map((testCase) => ({ testCase, why }));
    }
    const changed = new Set(set.modules.map((change) => change.module));
    return cases.flatMap((testCase) => {
      const hit = testCase.modules.filter((name) => changed.has(name));
      return hit.length > 0
        ? [{ testCase, why: `changed: ${hit.join(", ")}` }]
        : [];
    });
  }
  const byId = new Map(cases.map((testCase) => [testCase.id, testCase]));
  const unknown = words.filter((id) => !byId.has(id));
  if (unknown.length > 0) {
    throw new Error(`no selection case with the id ${unknown.join(", ")}`);
  }
  return [...new Set(words)].flatMap((id) => {
    const testCase = byId.get(id);
    return testCase === undefined ? [] : [{ testCase, why: "named" }];
  });
}

/** The message for one case: the prompt file with the need in place of `{{NEED}}`. */
export function promptFor(template: string, need: string): string {
  return template.replace("{{NEED}}", need).trim();
}

export interface Answer {
  modules: string[];
  env: string[];
}

function listOf(text: string): string[] {
  return text
    .split(",")
    .map((item) => item.replaceAll(/[`*"'[\]()]/g, "").trim())
    .filter((item) => item !== "" && item.toLowerCase() !== "none");
}

/**
 * The `MODULES:` and `ENV:` lines of a reply, or why the reply has no single pair. A line
 * may sit in bold or backticks, as a model writes it; module names are lowercased.
 */
export function parseAnswer(reply: string): Answer | string {
  const found: Record<"MODULES" | "ENV", string[]> = { MODULES: [], ENV: [] };
  for (const line of reply.split(/\r?\n/)) {
    const match = /^[\s>*_`-]*(MODULES|ENV)[*_`]*\s*:[*_`]*(.*)$/.exec(line);
    if (match) {
      found[match[1] as "MODULES" | "ENV"].push(match[2] ?? "");
    }
  }
  for (const label of ["MODULES", "ENV"] as const) {
    if (found[label].length !== 1) {
      return `the reply has ${String(found[label].length)} ${label}: lines, not 1`;
    }
  }
  return {
    modules: listOf(found.MODULES[0] ?? "").map((name) => name.toLowerCase()),
    env: listOf(found.ENV[0] ?? "").map((key) => key.toUpperCase()),
  };
}

/** The tree of a copy: its HEAD and its `git status --porcelain`. */
export interface TreeState {
  head: string;
  status: string;
}

export function treeState(dir: string): TreeState {
  const git = (args: string[]): string => {
    const result = spawnSync("git", ["-C", dir, ...args], {
      encoding: "utf-8",
    });
    return result.status === 0
      ? result.stdout.trim()
      : `(git ${args[0]} failed)`;
  };
  return {
    head: git(["rev-parse", "HEAD"]),
    status: git(["status", "--porcelain", "--untracked-files=all"]),
  };
}

/** Why the tree changed during the call, or undefined when it did not. */
export function treeChange(
  before: TreeState,
  after: TreeState
): string | undefined {
  if (before.head !== after.head) {
    return "the agent moved HEAD";
  }
  if (before.status !== after.status) {
    const changed = after.status
      .split("\n")
      .filter(
        (line) => line !== "" && !before.status.split("\n").includes(line)
      )
      .map((line) => line.slice(3));
    return `the agent changed files: ${changed.slice(0, 5).join(", ") || "(status differs)"}`;
  }
  return undefined;
}

/** The verdict on one reply against its case. `golden` is the base project's module set. */
export function scoreAnswer(
  testCase: Case,
  reply: string,
  golden: readonly string[]
): { verdict: Verdict; detail: string } {
  const answer = parseAnswer(reply);
  if (typeof answer === "string") {
    return { verdict: "FAIL", detail: answer };
  }
  const expected = new Set(testCase.modules);
  const named = new Set(
    answer.modules.filter(
      (name) => expected.has(name) || !golden.includes(name)
    )
  );
  const missing = [...expected].filter((name) => !named.has(name));
  const allowed = new Set(testCase.allowed);
  const extra = [...named].filter(
    (name) => !expected.has(name) && !allowed.has(name)
  );
  const envMissing = testCase.env.filter((key) => !answer.env.includes(key));
  const problems = [
    missing.length > 0 ? `missing modules: ${missing.join(", ")}` : "",
    extra.length > 0 ? `extra modules: ${extra.join(", ")}` : "",
    envMissing.length > 0 ? `missing env: ${envMissing.join(", ")}` : "",
  ].filter(Boolean);
  return problems.length > 0
    ? { verdict: "FAIL", detail: problems.join("; ") }
    : { verdict: "PASS", detail: `modules: ${[...named].join(", ")}` };
}

/** What the selection runner needs from the world, so a test can run it on a temp repo. */
export interface SelectDeps {
  /** Make the case's copy at `dest`. */
  makeCopy: (dest: string, testCase: Case) => Promise<void>;
  /** Run one agent call in `cwd`; `outDir` is the case's own output folder. */
  call: (input: {
    testCase: Case;
    cwd: string;
    outDir: string;
    message: string;
  }) => Promise<AgentOutput>;
  /** Stop what the call left running in `dest`, then delete the copy unless kept. */
  cleanup: (dest: string) => Promise<void>;
}

async function runCase(
  selected: Selected,
  input: {
    copies: string;
    out: string;
    golden: readonly string[];
    template: string;
    deps: SelectDeps;
  }
): Promise<CaseResult> {
  const { testCase, why } = selected;
  const dest = join(input.copies, testCase.id);
  const outDir = join(input.out, testCase.id);
  await mkdir(outDir, { recursive: true });
  const result = (
    verdict: Verdict,
    detail: string,
    output: { numTurns?: number; costUsd?: number } = {}
  ): CaseResult => ({
    id: testCase.id,
    why,
    verdict,
    detail,
    turns: output.numTurns ?? "unknown",
    costUsd: output.costUsd ?? "unknown",
  });
  try {
    try {
      await input.deps.makeCopy(dest, testCase);
    } catch (error) {
      return result(
        "FAIL",
        `could not make the copy: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    const before = treeState(dest);
    const out = await input.deps.call({
      testCase,
      cwd: dest,
      outDir,
      message: promptFor(input.template, testCase.need),
    });
    const after = treeState(dest);
    const output = readTurnOutput(out.stdout);
    await writeFile(join(outDir, "reply.md"), `${output.reply}\n`);
    if (out.timedOut) {
      return result("FAIL", "stopped at limit", output);
    }
    if (out.code !== 0) {
      return result("FAIL", `the agent exited ${String(out.code)}`, output);
    }
    const changed = treeChange(before, after);
    if (changed !== undefined) {
      return result("FAIL", changed, output);
    }
    const scored = scoreAnswer(testCase, output.reply, input.golden);
    return result(scored.verdict, scored.detail, output);
  } finally {
    await input.deps.cleanup(dest);
  }
}

/**
 * Runs every selected case, at most `concurrency` at once, and returns the results in the
 * order of `selected`. `copies` holds the copies and `out` the per-case output folders.
 */
export async function runSelection(input: {
  selected: readonly Selected[];
  copies: string;
  out: string;
  golden: readonly string[];
  template: string;
  concurrency: number;
  deps: SelectDeps;
  log?: (line: string) => void;
}): Promise<CaseResult[]> {
  const results: CaseResult[] = Array.from({ length: input.selected.length });
  let next = 0;
  const worker = async (): Promise<void> => {
    for (
      let selected = input.selected[next];
      selected !== undefined;
      selected = input.selected[next]
    ) {
      const index = next;
      next += 1;
      const done = await runCase(selected, input);
      results[index] = done;
      input.log?.(`${done.id}: ${done.verdict} ${done.detail}`);
    }
  };
  await Promise.all(
    Array.from(
      {
        length: Math.max(1, Math.min(input.concurrency, input.selected.length)),
      },
      worker
    )
  );
  return results;
}

export interface SelectHeader {
  revision: string;
  tree: "clean" | "dirty";
  run: string;
  agent: string[];
  base: string;
  /** What `--select` asked for: `changed`, `all` or the case ids. */
  selection: string;
  /** The tag `changed` diffed from. */
  since?: string;
  minutes: number;
}

function cell(text: string): string {
  return text
    .replaceAll("|", "/")
    .replaceAll(/\s*\n\s*/g, " ")
    .trim();
}

function money(cost: number | "unknown"): string {
  return cost === "unknown" ? "unknown" : `$${cost.toFixed(2)}`;
}

/** The table head `select.md` uses; `parseSelectReport` finds rows below it. */
export const TABLE_HEAD =
  "| Case | Why | Result | Detail | Turns | Cost |\n|------|-----|--------|--------|-------|------|";

/**
 * `select.md`: the header and one row per case. The bench gate reads the `Stage:` and
 * `Revision:` lines and the rows, so keep each label on its own line.
 */
export function formatSelectReport(
  header: SelectHeader,
  results: readonly CaseResult[]
): string {
  const sums = totals(
    results.map((result, index) => {
      const call = callOf(index + 1, 0, {});
      if (result.turns !== "unknown") {
        call.numTurns = result.turns;
      }
      if (result.costUsd !== "unknown") {
        call.costUsd = result.costUsd;
      }
      return call;
    })
  );
  const failed = results.filter((result) => result.verdict === "FAIL").length;
  const lines = [
    "# Agent benchmark: selection",
    "",
    "Stage: select",
    `Revision: ${header.revision}`,
    `Tree: ${header.tree}`,
    `Run: ${header.run}`,
    `Agent: ${header.agent.join(" ")}`,
    `Base: ${header.base}`,
    `Selection: ${header.selection}`,
    ...(header.since === undefined ? [] : [`Since: ${header.since}`]),
    `Time: ${String(header.minutes)} min`,
    `Cases: ${String(results.length)} run, ${String(results.length - failed)} PASS, ${String(failed)} FAIL`,
    `Cost: ${
      sums.costUsd === "unknown"
        ? "unknown (an agent call did not report it)"
        : `$${sums.costUsd.toFixed(2)}, the sum of what each agent call reported`
    }`,
    "",
    TABLE_HEAD,
    ...results.map(
      (result) =>
        `| ${cell(result.id)} | ${cell(result.why)} | ${result.verdict} | ${cell(result.detail)} | ${String(result.turns)} | ${money(result.costUsd)} |`
    ),
  ];
  return lines.join("\n");
}

/** One row of `select.md`, as read back. */
export interface SelectRow {
  id: string;
  why: string;
  verdict: Verdict;
  detail: string;
  turns: string;
  cost: string;
}

/** The `Revision:` line and the rows of a `select.md`. */
export function parseSelectReport(text: string): {
  revision?: string;
  rows: SelectRow[];
} {
  const revision = /^Revision:\s*(\S+)\s*$/m.exec(text)?.[1];
  const rows = text.split(/\r?\n/).flatMap((line): SelectRow[] => {
    const cells = line.split("|").map((part) => part.trim());
    if (cells.length !== 8 || cells[0] !== "" || cells[7] !== "") {
      return [];
    }
    const [
      ,
      id = "",
      why = "",
      verdict = "",
      detail = "",
      turns = "",
      cost = "",
    ] = cells;
    return verdict === "PASS" || verdict === "FAIL"
      ? [{ id, why, verdict, detail, turns, cost }]
      : [];
  });
  return revision === undefined ? { rows } : { revision, rows };
}

function gitText(args: string[]): string {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf-8" });
  return result.status === 0 ? result.stdout.trim() : "";
}

/**
 * The whole stage, as `scripts/agent-bench.ts --select` runs it: choose the cases, build
 * or reuse the golden base, run the cases, and write `select.md`. `command` is the agent
 * command, already resolved. With a `context`, the stage uses its tools, server and base
 * and leaves the server running for the caller to stop.
 */
export async function runSelectStage(input: {
  command: string[];
  runs: string;
  words: readonly string[];
  keep: boolean;
  context?: StageContext;
}): Promise<StageOutcome> {
  const cases = loadCases(root, MVP_MODULES);
  let since: string | undefined;
  const selected = selectCases(input.words, cases, () => {
    const set = readChangeSet(root, loadModules(root));
    since = set.since;
    return set;
  });
  const runId = `select-${runIdOf(new Date())}`;
  const copies = join(input.runs, runId);
  const out = `${copies}.out`;
  await mkdir(copies, { recursive: true });
  await mkdir(out, { recursive: true });
  console.log(
    `agent-bench: ${String(selected.length)} selection case(s), run ${runId}`
  );

  const started = Date.now();
  let base = "none";
  let results: CaseResult[] = [];
  if (selected.length > 0) {
    stopOnSignal(copies);
    const context =
      input.context ?? (await openStage(input.runs, join(out, "tools")));
    const { bin, registry } = context.tools;
    const template = readFileSync(PROMPT_FILE, "utf-8");
    try {
      base = context.base.hash;
      results = await runSelection({
        selected,
        copies,
        out,
        golden: MVP_MODULES,
        template,
        concurrency: SELECT_CONCURRENCY,
        log: (line) => {
          console.log(`agent-bench: ${line}`);
        },
        deps: {
          makeCopy: (dest) =>
            makeCopy(context.base, dest, {
              server: context.server,
              runs: input.runs,
            }),
          call: async ({ cwd, outDir, message }) => {
            const state = join(outDir, "state");
            await mkdir(state, { recursive: true });
            return callAgent(
              {
                command: input.command,
                cwd,
                env: agentEnv(input.runs, bin, registry, {
                  AGENT_BENCH_SESSION: randomUUID(),
                  AGENT_BENCH_STATE: state,
                  AGENT_BENCH_MAX_TURNS: SELECT_MAX_TURNS,
                }),
                transcripts: outDir,
                stderr: join(outDir, "agent.stderr.log"),
                deadline: Date.now() + SELECT_TIMEOUT_MS,
              },
              1,
              message
            );
          },
          cleanup: async (dest) => {
            await killStrays(dest);
            if (!input.keep) {
              await rm(dest, { force: true, recursive: true });
            }
          },
        },
      });
    } finally {
      if (input.context === undefined) {
        closeStage(context);
      }
    }
  }

  const minutes = Math.round((Date.now() - started) / 60_000);
  const report = formatSelectReport(
    {
      revision: gitText(["rev-parse", "HEAD"]) || "unknown",
      tree: gitText(["status", "--porcelain"]) === "" ? "clean" : "dirty",
      run: runId,
      agent: input.command,
      base,
      selection: input.words.length === 0 ? "changed" : input.words.join(" "),
      ...(since === undefined ? {} : { since }),
      minutes,
    },
    results
  );
  const reportFile = join(out, "select.md");
  await writeFile(reportFile, `${report}\n`);
  await writeFile(
    join(out, "select.json"),
    `${JSON.stringify(results, null, 2)}\n`
  );
  console.log(`\n${report}\n\nagent-bench: report at ${reportFile}`);
  const strays = await killStrays(copies);
  if (strays.length > 0) {
    throw new Error(`could not stop pid ${strays.join(", ")}`);
  }
  const failed = results.filter((result) => result.verdict === "FAIL").length;
  return {
    code: failed > 0 ? 1 : 0,
    report,
    reportFile,
    minutes,
    costUsd: stageCost(results.map((result) => result.costUsd)),
    ran: `${String(results.length)} case(s)`,
    result: `${String(results.length - failed)} PASS, ${String(failed)} FAIL`,
  };
}
