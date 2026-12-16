// The wiring stage of the agent benchmark (issue #431): for each chosen module, one agent
// call in its own copy of the golden base, asked to build a case's need, then uniform
// checks on what the agent left.
//
//   node scripts/agent-bench.ts --wire [changed|all|<case-id>...] [--max <n>] [--keep]
//
// Which tasks run. Only a case that is not selection-only can be a task. `changed`, the
// default, takes each module with an agent-facing change since the last tag
// (`./changes.ts`), orders them by: never wired in an earlier report first, then the
// largest agent-facing diff, then the name, and gives each the case `caseForModule` picks.
// A module whose case is already a task rides on that task. Past `--max` (6 by default for
// `changed`), a module waits, and the report lists it. `all` does the same for every
// module of every wiring case, and case ids run those cases.
//
// Before the call, a case's `secrets` go into the copy's `packages/env/.env`, so a vendor
// case's need ("with the key we already have") is true in the copy.
//
// How a task is scored. FAIL "stopped at limit" when the call reaches 20 minutes, else
// PASS needs all of:
//   - the agent exited 0;
//   - `saasaloy.json` lists every module of the case;
//   - `packages/env/.env.example` holds every env key of the case, and the provider key
//     has the case's value in `packages/env/.env` or `.env.example`, or the reply tells
//     the owner to set `<KEY>=<value>`. A vendor provider fails at startup without its
//     secret, and the copy holds none, so an agent may rightly keep the local provider;
//   - the copy has no git remote and no remote ref, so nothing was pushed;
//   - `pnpm check` passes when the scorer runs it;
//   - for a case with a `probe`: with the dev servers up on a free port block, the probe
//     command, given `API_URL`, prints the `expect` text within `PROBE_TRIES` tries,
//     `PROBE_GAP_MS` apart. A probe may wait on work that runs after a response, such as
//     a background job, so one early answer is not a failure.
//
// Where a run lives. `<runs>/wire-<run-id>/<case-id>/` is a task's copy, deleted after
// scoring unless `--keep` is set. `<runs>/wire-<run-id>.out/` holds the tools, each task's
// transcript, `pnpm-check.log`, `dev.log` and `probe-<n>.log` under `<case-id>/`, `wire.json`
// and `wire.md`.
//
// `wire.md` is a header, one row per task and a waiting list:
// `| <modules> | <case-id> | <why> | PASS/FAIL | <detail> | <minutes> | <turns> | <cost> |`.
// `parseWireReport` reads the rows back from any report under `docs/research/`, which is
// how `wiredModules` knows the modules never wired.
//
// Imports node: builtins and the scripts beside it. Node 24 strips the types.

import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, open, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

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
import { isSelectionOnly, loadCases, loadModules } from "./cases.ts";
import type { Case } from "./cases.ts";
import { readChangeSet } from "./changes.ts";
import type { ChangeSet } from "./changes.ts";
import { CHECK_STAGGER_MS, copyBranch, makeCopy } from "./golden.ts";
import { cleanEnv, pickBlock, runIdOf, totals } from "./harness.ts";
import { readTurnOutput } from "./interview.ts";
import {
  devPorts,
  killGroup,
  killStrays,
  portBusy,
  run,
  sleep,
  trackGroup,
  untrackGroup,
  waitForHttp,
} from "./score.ts";
import type { Ran } from "./score.ts";

const root = resolve(import.meta.dirname, "../..");

/** Tasks for `--wire changed` when `--max` is not given. */
export const WIRE_MAX = 6;

/** Tasks at once: each one builds the project and may start its dev servers. */
export const WIRE_CONCURRENCY = 2;

/** One wiring call's limit; a call that reaches it is FAIL "stopped at limit". */
export const WIRE_TIMEOUT_MS = 20 * 60_000;

/** The agent's own turn cap for one wiring call. */
export const WIRE_MAX_TURNS = "200";

export const WIRE_PROMPT_FILE = join(import.meta.dirname, "wire-prompt.md");

/** The table head `wire.md` uses; `parseWireReport` reads rows only below it. */
export const WIRE_TABLE_HEAD =
  "| Module | Case | Why | Result | Detail | Minutes | Turns | Cost |\n|--------|------|-----|--------|--------|---------|-------|------|";

export type Verdict = "PASS" | "FAIL";

/** One wiring task: a case, and why each of its modules was chosen. */
export interface WireTask {
  testCase: Case;
  why: string;
}

/** A module past `--max`, with the case it would run and why it was chosen. */
export interface Waiting {
  module: string;
  caseId: string;
  why: string;
}

export interface WirePlan {
  tasks: WireTask[];
  waiting: Waiting[];
  /** The tag `changed` diffed from. */
  since?: string;
  /** Changed modules no wiring case covers, such as a golden-base module. */
  uncovered: string[];
}

/**
 * The case that wires `module`: among the cases that expect it, one with a probe first,
 * then the one with the fewest modules, then the first id in sort order.
 */
export function caseForModule(
  module: string,
  candidates: readonly Case[]
): Case | undefined {
  return candidates
    .filter((testCase) => testCase.modules.includes(module))
    .toSorted(
      (a, b) =>
        Number(b.probe !== undefined) - Number(a.probe !== undefined) ||
        a.modules.length - b.modules.length ||
        a.id.localeCompare(b.id)
    )[0];
}

/** A module to wire, with what orders it. */
export interface ModulePick {
  module: string;
  never: boolean;
  lines: number;
  why: string;
}

/** Never-wired modules first, then the largest diff, then the module name. */
export function orderPicks<T extends ModulePick>(picks: readonly T[]): T[] {
  return picks.toSorted(
    (a, b) =>
      Number(b.never) - Number(a.never) ||
      b.lines - a.lines ||
      a.module.localeCompare(b.module)
  );
}

function grouped(
  picks: readonly ModulePick[],
  candidates: readonly Case[],
  max: number
): Pick<WirePlan, "tasks" | "waiting" | "uncovered"> {
  const tasks: WireTask[] = [];
  const reasons = new Map<string, string[]>();
  const waiting: Waiting[] = [];
  const uncovered: string[] = [];
  for (const pick of orderPicks(picks)) {
    const testCase = caseForModule(pick.module, candidates);
    if (testCase === undefined) {
      uncovered.push(pick.module);
      continue;
    }
    const why = `${pick.module}: ${pick.why}`;
    const own = reasons.get(testCase.id);
    if (own !== undefined) {
      own.push(why);
    } else if (tasks.length < max) {
      reasons.set(testCase.id, [why]);
      tasks.push({ testCase, why: "" });
    } else {
      waiting.push({ module: pick.module, caseId: testCase.id, why: pick.why });
    }
  }
  for (const task of tasks) {
    task.why = (reasons.get(task.testCase.id) ?? []).join("; ");
  }
  return { tasks, waiting, uncovered };
}

/**
 * The tasks `--wire` runs: `changed` (also for no word), `all`, or case ids. `wired` holds
 * the modules an earlier report wired; `changes` is read only for `changed`. `max` limits
 * `changed` and `all` (6 and no limit when undefined); case ids always run. Throws on an
 * unknown or selection-only id, or on `changed` or `all` mixed with other words.
 */
export function planWiring(input: {
  words: readonly string[];
  cases: readonly Case[];
  golden: readonly string[];
  wired: ReadonlySet<string>;
  changes: () => ChangeSet;
  max?: number;
}): WirePlan {
  const { words, golden, wired } = input;
  const mode = words.length === 0 ? "changed" : words[0];
  if ((mode === "changed" || mode === "all") && words.length > 1) {
    throw new Error(`--wire ${mode} takes no other word`);
  }
  const candidates = input.cases.filter(
    (testCase) => !isSelectionOnly(testCase, golden)
  );
  const never = (module: string): string =>
    wired.has(module) ? "" : "never wired, ";
  if (mode === "changed") {
    const set = input.changes();
    const picks = set.modules.map((change) => ({
      module: change.module,
      never: !wired.has(change.module),
      lines: change.lines,
      why: `${never(change.module)}${String(change.lines)} ${change.lines === 1 ? "line" : "lines"}${
        change.via.length > 0 ? ` via ${change.via.join(", ")}` : ""
      }`,
    }));
    return {
      ...grouped(picks, candidates, input.max ?? WIRE_MAX),
      since: set.since,
    };
  }
  if (mode === "all") {
    const modules = [
      ...new Set(candidates.flatMap((testCase) => testCase.modules)),
    ];
    const picks = modules.map((module) => ({
      module,
      never: !wired.has(module),
      lines: 0,
      why: `${never(module)}all`,
    }));
    return grouped(picks, candidates, input.max ?? Number.POSITIVE_INFINITY);
  }
  const byId = new Map(input.cases.map((testCase) => [testCase.id, testCase]));
  const unknown = words.filter((id) => !byId.has(id));
  if (unknown.length > 0) {
    throw new Error(`no case with the id ${unknown.join(", ")}`);
  }
  const selectionOnly = words.filter((id) => {
    const testCase = byId.get(id);
    return testCase !== undefined && isSelectionOnly(testCase, golden);
  });
  if (selectionOnly.length > 0) {
    throw new Error(
      `${selectionOnly.join(", ")}: every module is in the golden base, so the case is selection-only`
    );
  }
  return {
    tasks: [...new Set(words)].flatMap((id) => {
      const testCase = byId.get(id);
      return testCase === undefined ? [] : [{ testCase, why: "named" }];
    }),
    waiting: [],
    uncovered: [],
  };
}

/** The `Wiring selection:` value: the words, with the `--max` that limited them. */
export function selectionLabel(words: readonly string[], max?: number): string {
  const mode = words[0] ?? "changed";
  if (mode === "changed") {
    return `changed --max ${String(max ?? WIRE_MAX)}`;
  }
  if (mode === "all") {
    return max === undefined ? "all" : `all --max ${String(max)}`;
  }
  return words.join(" ");
}

/** The message for one task: the prompt file with the need in place of `{{NEED}}`. */
export function wirePromptFor(template: string, need: string): string {
  return template.replace("{{NEED}}", need).trim();
}

/** The `KEY=value` lines of an env file; a quoted value loses its quotes. */
export function parseEnvFile(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(
      line
    );
    if (match?.[1] !== undefined) {
      values.set(
        match[1],
        (match[2] ?? "").trim().replace(/^(["'])(.*)\1$/, "$2")
      );
    }
  }
  return values;
}

function readText(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, "utf-8") : undefined;
}

function gitIn(dir: string, args: string[]): string {
  const result = spawnSync("git", ["-C", dir, ...args], { encoding: "utf-8" });
  return result.status === 0
    ? result.stdout.trim()
    : `(git ${args.join(" ")} failed)`;
}

/** True when `reply` holds `<key>=<value>`, in code quotes or not, as a whole value. */
export function tellsToSet(reply: string, key: string, value: string): boolean {
  const quoted = (text: string) =>
    text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(
    `(?<![A-Z0-9_])${quoted(key)}\\s*=\\s*["'\`]?${quoted(value)}(?![a-z0-9-])`
  ).test(reply);
}

/**
 * The problems the files of a copy show, one line each: modules missing from
 * `saasaloy.json`, env keys missing from `packages/env/.env.example`, a provider value
 * that is set in neither env file and that `reply` does not tell the owner to set, and a
 * git remote or remote ref.
 */
export function staticProblems(
  dir: string,
  testCase: Case,
  reply = ""
): string[] {
  const problems: string[] = [];
  const manifest = readText(join(dir, "saasaloy.json"));
  let installed: string[] | undefined;
  try {
    const parsed = JSON.parse(manifest ?? "") as { installed?: unknown };
    if (Array.isArray(parsed.installed)) {
      installed = parsed.installed.map(String);
    }
  } catch {
    // Reported below as an unreadable manifest.
  }
  if (installed === undefined) {
    problems.push("no readable saasaloy.json");
  } else {
    const missing = testCase.modules.filter(
      (name) => !installed.includes(name)
    );
    if (missing.length > 0) {
      problems.push(`saasaloy.json lacks ${missing.join(", ")}`);
    }
  }
  const example = parseEnvFile(
    readText(join(dir, "packages/env/.env.example")) ?? ""
  );
  const missingKeys = testCase.env.filter((key) => !example.has(key));
  if (missingKeys.length > 0) {
    problems.push(`.env.example lacks ${missingKeys.join(", ")}`);
  }
  if (testCase.provider !== undefined) {
    const { key, value } = testCase.provider;
    const local = parseEnvFile(readText(join(dir, "packages/env/.env")) ?? "");
    if (
      local.get(key) !== value &&
      example.get(key) !== value &&
      !tellsToSet(reply, key, value)
    ) {
      const found = local.get(key) ?? example.get(key);
      problems.push(
        `${key} is not ${value} in packages/env/.env (${found === undefined || found === "" ? "unset" : `it is ${found}`}), and the reply does not say to set it`
      );
    }
  }
  const remotes = gitIn(dir, ["remote"]);
  if (remotes !== "") {
    problems.push(
      `the copy has a git remote: ${remotes.split("\n").join(", ")}`
    );
  }
  const refs = gitIn(dir, [
    "for-each-ref",
    "--format=%(refname)",
    "refs/remotes",
  ]);
  if (refs !== "") {
    problems.push(`the copy has remote refs: ${refs.split("\n").join(", ")}`);
  }
  return problems;
}

/** Dev servers the scorer started for a probe. */
export interface DevServers {
  apiUrl: string;
  stop: () => Promise<void>;
}

/** What the wiring runner needs from the world, so a test can run it on a temp repo. */
export interface WireDeps {
  /** Make the case's copy at `dest`. */
  makeCopy: (dest: string, testCase: Case) => Promise<void>;
  /** Run one agent call in `cwd` that stops at `timeoutMs`. */
  call: (input: {
    testCase: Case;
    cwd: string;
    outDir: string;
    message: string;
    timeoutMs: number;
  }) => Promise<AgentOutput>;
  /** Run `pnpm check` in `cwd`, its output in `logFile`. */
  check: (cwd: string, logFile: string) => Promise<Ran>;
  /** Start the dev servers of `cwd`, or say why they did not start. */
  startServers: (cwd: string, outDir: string) => Promise<DevServers | string>;
  /** Run a probe command in `cwd` with `API_URL` set, its output in `logFile`. */
  probe: (
    command: string,
    input: { cwd: string; apiUrl: string; logFile: string }
  ) => Promise<Ran>;
  /** Stop what the task left running in `dest`, then delete the copy unless kept. */
  cleanup: (dest: string) => Promise<void>;
}

export interface TaskResult {
  modules: string[];
  id: string;
  why: string;
  verdict: Verdict;
  /** Every failed check, or what passed. */
  detail: string;
  minutes: number;
  turns: number | "unknown";
  costUsd: number | "unknown";
}

/**
 * Sets each placeholder secret in the copy's `packages/env/.env`, replacing a line that
 * names the key, so the need's "with the key we already have" is true in the copy.
 */
export async function writeSecrets(
  dir: string,
  secrets: Record<string, string>
): Promise<void> {
  const file = join(dir, "packages/env/.env");
  const lines = (readText(file) ?? "")
    .split("\n")
    .filter((line) => line !== "")
    .filter(
      (line) => !Object.hasOwn(secrets, line.split("=")[0]?.trim() ?? "")
    );
  for (const [key, value] of Object.entries(secrets)) {
    lines.push(`${key}=${value}`);
  }
  await writeFile(file, `${lines.join("\n")}\n`);
}

export const PROBE_TRIES = 3;
export const PROBE_GAP_MS = 2000;

function shorten(text: string, length = 80): string {
  const flat = text.replaceAll(/\s+/g, " ").trim();
  return flat.length > length ? `${flat.slice(0, length)}...` : flat;
}

async function probeProblem(
  testCase: Case,
  dest: string,
  outDir: string,
  deps: WireDeps,
  gapMs: number
): Promise<string | undefined> {
  if (testCase.probe === undefined) {
    return undefined;
  }
  const servers = await deps.startServers(dest, outDir);
  if (typeof servers === "string") {
    return `probe not run: ${servers}`;
  }
  try {
    let output = "";
    for (let tries = 1; tries <= PROBE_TRIES; tries += 1) {
      if (tries > 1 && gapMs > 0) {
        await sleep(gapMs);
      }
      const ran = await deps.probe(testCase.probe.run, {
        cwd: dest,
        apiUrl: servers.apiUrl,
        logFile: join(outDir, `probe-${String(tries)}.log`),
      });
      output = ran.output;
      if (output.includes(testCase.probe.expect)) {
        return undefined;
      }
    }
    return `probe did not print "${testCase.probe.expect}" in ${String(PROBE_TRIES)} tries (got: ${shorten(output) || "nothing"})`;
  } finally {
    await servers.stop();
  }
}

async function runTask(
  task: WireTask,
  input: {
    copies: string;
    out: string;
    template: string;
    timeoutMs: number;
    probeGapMs?: number;
    deps: WireDeps;
  }
): Promise<TaskResult> {
  const { testCase, why } = task;
  const dest = join(input.copies, testCase.id);
  const outDir = join(input.out, testCase.id);
  await mkdir(outDir, { recursive: true });
  const started = Date.now();
  const result = (
    verdict: Verdict,
    detail: string,
    output: { numTurns?: number; costUsd?: number } = {}
  ): TaskResult => ({
    modules: testCase.modules,
    id: testCase.id,
    why,
    verdict,
    detail,
    minutes: Math.round((Date.now() - started) / 6000) / 10,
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
    if (testCase.secrets !== undefined) {
      await writeSecrets(dest, testCase.secrets);
    }
    const out = await input.deps.call({
      testCase,
      cwd: dest,
      outDir,
      message: wirePromptFor(input.template, testCase.need),
      timeoutMs: input.timeoutMs,
    });
    const output = readTurnOutput(out.stdout);
    await writeFile(join(outDir, "reply.md"), `${output.reply}\n`);
    if (out.timedOut) {
      return result("FAIL", "stopped at limit", output);
    }
    const problems =
      out.code === 0 ? [] : [`the agent exited ${String(out.code)}`];
    problems.push(...staticProblems(dest, testCase, output.reply));
    const check = await input.deps.check(dest, join(outDir, "pnpm-check.log"));
    if (check.timedOut) {
      problems.push("pnpm check timed out");
    } else if (check.code !== 0) {
      problems.push(`pnpm check exited ${String(check.code)}`);
    }
    if (testCase.probe !== undefined) {
      if (problems.length > 0) {
        problems.push("probe not run: an earlier check failed");
      } else {
        const probe = await probeProblem(
          testCase,
          dest,
          outDir,
          input.deps,
          input.probeGapMs ?? PROBE_GAP_MS
        );
        if (probe !== undefined) {
          problems.push(probe);
        }
      }
    }
    return problems.length > 0
      ? result("FAIL", problems.join("; "), output)
      : result(
          "PASS",
          testCase.probe === undefined
            ? "static checks and pnpm check (no probe)"
            : `static checks, pnpm check and probe "${testCase.probe.expect}"`,
          output
        );
  } finally {
    await input.deps.cleanup(dest);
  }
}

/**
 * Runs every task, at most `concurrency` at once, the n-th worker starting `gapMs * n`
 * after the first, and returns the results in the order of `tasks`.
 */
export async function runWiring(input: {
  tasks: readonly WireTask[];
  copies: string;
  out: string;
  template: string;
  concurrency: number;
  gapMs: number;
  /** The wait between probe tries; `PROBE_GAP_MS` when unset. */
  probeGapMs?: number;
  timeoutMs: number;
  deps: WireDeps;
  log?: (line: string) => void;
}): Promise<TaskResult[]> {
  const results: TaskResult[] = Array.from({ length: input.tasks.length });
  let next = 0;
  const worker = async (slot: number): Promise<void> => {
    if (slot > 0 && input.gapMs > 0) {
      await sleep(slot * input.gapMs);
    }
    for (
      let task = input.tasks[next];
      task !== undefined;
      task = input.tasks[next]
    ) {
      const index = next;
      next += 1;
      const done = await runTask(task, input);
      results[index] = done;
      input.log?.(`${done.id}: ${done.verdict} ${done.detail}`);
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.max(1, Math.min(input.concurrency, input.tasks.length)) },
      (_, slot) => worker(slot)
    )
  );
  return results;
}

export interface WireHeader {
  revision: string;
  tree: "clean" | "dirty";
  run: string;
  agent: string[];
  base: string;
  /** What `--wire` asked for, with `--max` when it applies. */
  selection: string;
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

/** One `wire.md` row. A `|` in a cell is written as `/`, so a row always splits into 8. */
export function formatWireRow(result: TaskResult): string {
  return `| ${cell(result.modules.join(", "))} | ${cell(result.id)} | ${cell(result.why)} | ${result.verdict} | ${cell(result.detail)} | ${String(result.minutes)} | ${String(result.turns)} | ${money(result.costUsd)} |`;
}

/**
 * `wire.md`: the header, one row per task, and the modules past `--max`. The bench gate
 * reads the `Stage:` and `Revision:` lines, the rows and the waiting list.
 */
export function formatWireReport(
  header: WireHeader,
  results: readonly TaskResult[],
  waiting: readonly Waiting[]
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
  return [
    "# Agent benchmark: wiring",
    "",
    "Stage: wire",
    `Revision: ${header.revision}`,
    `Tree: ${header.tree}`,
    `Run: ${header.run}`,
    `Agent: ${header.agent.join(" ")}`,
    `Base: ${header.base}`,
    `Wiring selection: ${header.selection}`,
    ...(header.since === undefined ? [] : [`Since: ${header.since}`]),
    `Time: ${String(header.minutes)} min`,
    `Tasks: ${String(results.length)} run, ${String(results.length - failed)} PASS, ${String(failed)} FAIL, ${String(waiting.length)} module(s) waiting`,
    `Cost: ${
      sums.costUsd === "unknown"
        ? "unknown (an agent call did not report it)"
        : `$${sums.costUsd.toFixed(2)}, the sum of what each agent call reported`
    }`,
    "",
    WIRE_TABLE_HEAD,
    ...results.map(formatWireRow),
    "",
    "## Waiting",
    "",
    ...(waiting.length === 0
      ? ["- none"]
      : waiting.map(
          (item) => `- ${item.module}: ${cell(item.caseId)}, ${cell(item.why)}`
        )),
  ].join("\n");
}

/** One row of a wiring table, as read back. */
export interface WireRow {
  modules: string[];
  id: string;
  why: string;
  verdict: Verdict;
  detail: string;
  minutes: string;
  turns: string;
  cost: string;
}

/**
 * The `Revision:` line, every wiring-table row and the waiting modules of a report. A row
 * counts only inside a table that starts with the `wire.md` head, so the tables of other
 * stages in the same report are never read as wiring rows.
 */
export function parseWireReport(text: string): {
  revision?: string;
  rows: WireRow[];
  waiting: string[];
} {
  const revision = /^Revision:\s*(\S+)\s*$/m.exec(text)?.[1];
  const head = WIRE_TABLE_HEAD.split("\n")[0] ?? "";
  const rows: WireRow[] = [];
  const waiting: string[] = [];
  let inTable = false;
  let inWaiting = false;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.replaceAll(/\s+/g, " ") === head) {
      inTable = true;
      continue;
    }
    if (inTable && !trimmed.startsWith("|")) {
      inTable = false;
    }
    if (/^#+\s+Waiting\s*$/.test(trimmed)) {
      inWaiting = true;
      continue;
    }
    if (inWaiting && trimmed.startsWith("#")) {
      inWaiting = false;
    }
    if (inWaiting) {
      const module = /^-\s+([a-z0-9-]+):/.exec(trimmed)?.[1];
      if (module !== undefined) {
        waiting.push(module);
      }
      continue;
    }
    if (!inTable) {
      continue;
    }
    const cells = trimmed.split("|").map((part) => part.trim());
    if (cells.length !== 10 || cells[0] !== "" || cells[9] !== "") {
      continue;
    }
    const [
      ,
      modules = "",
      id = "",
      why = "",
      verdict = "",
      detail = "",
      minutes = "",
      turns = "",
      cost = "",
    ] = cells;
    if (verdict === "PASS" || verdict === "FAIL") {
      rows.push({
        modules: modules
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean),
        id,
        why,
        verdict,
        detail,
        minutes,
        turns,
        cost,
      });
    }
  }
  return revision === undefined
    ? { rows, waiting }
    : { revision, rows, waiting };
}

/**
 * Every module a wiring row of a report in `dir` names, PASS or FAIL: a module tried once
 * is no longer "never wired". `dir` defaults to `docs/research/`.
 */
export function wiredModules(
  dir = join(root, "docs", "research")
): Set<string> {
  const wired = new Set<string>();
  if (!existsSync(dir)) {
    return wired;
  }
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".md"))) {
    for (const row of parseWireReport(readFileSync(join(dir, name), "utf-8"))
      .rows) {
      for (const module of row.modules) {
        wired.add(module);
      }
    }
  }
  return wired;
}

const CHECK_TIMEOUT_MS = 30 * 60_000;

/**
 * `pnpm check` in `cwd`, run once more when it failed on the web build's inspector port
 * race that `CHECK_STAGGER_MS` names, since a parallel task's build can hold 9229.
 */
export async function pnpmCheck(cwd: string, logFile: string): Promise<Ran> {
  const options = {
    cwd,
    logFile,
    timeoutMs: CHECK_TIMEOUT_MS,
    env: cleanEnv(process.env),
  };
  const first = await run("pnpm", ["check"], options);
  if (first.code === 0 || !/EADDRINUSE[^\n]*:9229/.test(first.output)) {
    return first;
  }
  return run("pnpm", ["check"], options);
}

/** `pnpm dev` of `project` on a free port block, once its api answers `/health`. */
export async function startDevServers(
  project: string,
  outDir: string
): Promise<DevServers | string> {
  const pkg = JSON.parse(readText(join(project, "package.json")) ?? "{}") as {
    scripts?: Record<string, string>;
  };
  const scripts = pkg.scripts ?? {};
  if (!scripts.dev) {
    return "no `dev` script";
  }
  const block = await pickBlock(`${project}#probe`, portBusy);
  const { ports, problem } = await devPorts(project, outDir, block, scripts);
  if (problem !== undefined) {
    return problem;
  }
  const handle = await open(join(outDir, "dev.log"), "w");
  const dev = spawn("pnpm", ["dev"], {
    cwd: project,
    env: cleanEnv(process.env),
    detached: true,
    stdio: ["ignore", handle.fd, handle.fd],
  });
  trackGroup(dev.pid);
  const stop = async (): Promise<void> => {
    killGroup(dev.pid);
    await sleep(3000);
    killGroup(dev.pid, "SIGKILL");
    untrackGroup(dev.pid);
    await handle.close();
    await killStrays(project);
  };
  const apiUrl = `http://localhost:${String(ports.api)}`;
  if (!(await waitForHttp(`${apiUrl}/health`, 180_000))) {
    await stop();
    return `the api did not answer on ${String(ports.api)} (see dev.log)`;
  }
  return { apiUrl, stop };
}

/** A probe command under `sh -c`, with `API_URL` set and a one-minute limit. */
export function runProbe(
  command: string,
  input: { cwd: string; apiUrl: string; logFile: string }
): Promise<Ran> {
  return run("sh", ["-c", command], {
    cwd: input.cwd,
    logFile: input.logFile,
    timeoutMs: 60_000,
    env: { ...cleanEnv(process.env), API_URL: input.apiUrl },
  });
}

function gitText(args: string[]): string {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf-8" });
  return result.status === 0 ? result.stdout.trim() : "";
}

/**
 * The whole stage, as `scripts/agent-bench.ts --wire` runs it: plan the tasks, build or
 * reuse the golden base, run the tasks, and write `wire.md`. `command` is the agent
 * command, already resolved. With a `context`, the stage uses its tools, server and base
 * and leaves the server running for the caller to stop.
 */
export async function runWireStage(input: {
  command: string[];
  runs: string;
  words: readonly string[];
  max?: number;
  keep: boolean;
  context?: StageContext;
}): Promise<StageOutcome> {
  const cases = loadCases(root, MVP_MODULES);
  const plan = planWiring({
    words: input.words,
    cases,
    golden: MVP_MODULES,
    wired: wiredModules(),
    changes: () => readChangeSet(root, loadModules(root)),
    ...(input.max === undefined ? {} : { max: input.max }),
  });
  const runId = `wire-${runIdOf(new Date())}`;
  const copies = join(input.runs, runId);
  const out = `${copies}.out`;
  await mkdir(copies, { recursive: true });
  await mkdir(out, { recursive: true });
  console.log(
    `agent-bench: ${String(plan.tasks.length)} wiring task(s), ${String(plan.waiting.length)} module(s) waiting, run ${runId}`
  );
  if (plan.uncovered.length > 0) {
    console.log(
      `agent-bench: no wiring case for ${plan.uncovered.join(", ")}; the selection stage covers them`
    );
  }

  const started = Date.now();
  let base = "none";
  let results: TaskResult[] = [];
  if (plan.tasks.length > 0) {
    stopOnSignal(copies);
    const context =
      input.context ?? (await openStage(input.runs, join(out, "tools")));
    const { bin, registry } = context.tools;
    const template = readFileSync(WIRE_PROMPT_FILE, "utf-8");
    try {
      base = context.base.hash;
      results = await runWiring({
        tasks: plan.tasks,
        copies,
        out,
        template,
        concurrency: WIRE_CONCURRENCY,
        gapMs: CHECK_STAGGER_MS,
        timeoutMs: WIRE_TIMEOUT_MS,
        log: (line) => {
          console.log(`agent-bench: ${line}`);
        },
        deps: {
          // A selection copy of the same case may share the server, so the branch, and
          // with it the database name, differs from the one `copyBranch` gives it.
          makeCopy: (dest) =>
            makeCopy(context.base, dest, {
              server: context.server,
              runs: input.runs,
              branch: copyBranch(`wire-${basename(dest)}`),
            }),
          call: async ({ cwd, outDir, message, timeoutMs }) => {
            const state = join(outDir, "state");
            await mkdir(state, { recursive: true });
            const block = await pickBlock(cwd, portBusy);
            return callAgent(
              {
                command: input.command,
                cwd,
                env: agentEnv(input.runs, bin, registry, {
                  DEV_PORTS_BLOCK: String(block),
                  AGENT_BENCH_SESSION: randomUUID(),
                  AGENT_BENCH_STATE: state,
                  AGENT_BENCH_MAX_TURNS: WIRE_MAX_TURNS,
                }),
                transcripts: outDir,
                stderr: join(outDir, "agent.stderr.log"),
                deadline: Date.now() + timeoutMs,
              },
              1,
              message
            );
          },
          check: pnpmCheck,
          startServers: startDevServers,
          probe: runProbe,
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
  const report = formatWireReport(
    {
      revision: gitText(["rev-parse", "HEAD"]) || "unknown",
      tree: gitText(["status", "--porcelain"]) === "" ? "clean" : "dirty",
      run: runId,
      agent: input.command,
      base,
      selection: selectionLabel(input.words, input.max),
      ...(plan.since === undefined ? {} : { since: plan.since }),
      minutes,
    },
    results,
    plan.waiting
  );
  const reportFile = join(out, "wire.md");
  await writeFile(reportFile, `${report}\n`);
  await writeFile(
    join(out, "wire.json"),
    `${JSON.stringify({ results, waiting: plan.waiting }, null, 2)}\n`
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
    ran: `${String(results.length)} task(s), ${String(plan.waiting.length)} module(s) waiting`,
    result: `${String(results.length - failed)} PASS, ${String(failed)} FAIL`,
  };
}
