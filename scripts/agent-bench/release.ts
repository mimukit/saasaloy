// The repo side of the bench gate (`../bench-gate.ts`): what the release calls for, how a
// report in `docs/research/` is read, what changed since a result's revision, and the
// `report.md` that `scripts/agent-bench.ts --release` writes. The release preflight and
// `--release` both call `readBenchNeeds`, so the gate and the run agree on what is due.
//
// `report.md` is a header, a table with one row for each stage, then each stage's own
// report as it wrote it: `select.md`, `wire.md` and the spine's `score.md`. Each of those
// keeps its `Stage:` or `Brief:` line, which is where the gate splits the report, so a
// maintainer can copy `report.md` into `docs/research/` unchanged.
//
// Imports node: builtins and the scripts beside it. Node 24 strips the types.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  benchBriefs,
  parseSpineBlock,
  REPORT_DIR,
  REPORT_NAME,
  spineBrief,
  spineHits,
  splitBlocks,
} from "../bench-gate.ts";
import type { BenchNeeds, BenchReport, Staleness } from "../bench-gate.ts";
import { MVP_MODULES } from "../scaffold-check.ts";
import { loadCases, loadModules } from "./cases.ts";
import type { Case } from "./cases.ts";
import { lastTag, readChangeSet } from "./changes.ts";
import type { ChangeSet } from "./changes.ts";
import { parseSelectReport, selectCases } from "./select.ts";
import { parseWireReport, planWiring, wiredModules } from "./wire.ts";

/** A report's select, wire and spine blocks. */
export function parseBenchReport(file: string, text: string): BenchReport {
  const report: BenchReport = { file, select: [], wire: [], spine: [] };
  for (const block of splitBlocks(text)) {
    if (block.kind === "select") {
      const parsed = parseSelectReport(block.text);
      report.select.push({
        ...(parsed.revision === undefined ? {} : { revision: parsed.revision }),
        rows: parsed.rows.map(({ id, verdict, detail }) => ({
          id,
          verdict,
          detail,
        })),
      });
    } else if (block.kind === "wire") {
      const parsed = parseWireReport(block.text);
      report.wire.push({
        ...(parsed.revision === undefined ? {} : { revision: parsed.revision }),
        rows: parsed.rows.map(({ modules, id, verdict, detail }) => ({
          modules,
          id,
          verdict,
          detail,
        })),
        waiting: parsed.waiting,
      });
    } else {
      report.spine.push(parseSpineBlock(block.brief ?? "", block.text));
    }
  }
  return report;
}

/** Every report in `<root>/docs/research/` whose name matches `REPORT_NAME`. */
export function readBenchReports(root: string): BenchReport[] {
  const dir = join(root, REPORT_DIR);
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((file) => REPORT_NAME.test(file))
    .map((file) =>
      parseBenchReport(file, readFileSync(join(dir, file), "utf-8"))
    );
}

/**
 * What the release calls for, from one change set: the cases `--select changed` picks,
 * each changed module with a wiring case (marked `waiting` past `--max 6`), and the
 * changed spine paths. `changed` is every changed path in the same range.
 */
export function benchNeeds(input: {
  cases: readonly Case[];
  golden: readonly string[];
  wired: ReadonlySet<string>;
  changes: ChangeSet;
  changed: readonly string[];
}): BenchNeeds {
  const select = selectCases([], input.cases, () => input.changes).map(
    ({ testCase, why }) => ({ id: testCase.id, modules: testCase.modules, why })
  );
  const plan = planWiring({
    words: [],
    cases: input.cases,
    golden: input.golden,
    wired: input.wired,
    changes: () => input.changes,
  });
  const inTask = new Map<string, string>();
  for (const task of plan.tasks) {
    for (const module of task.testCase.modules) {
      inTask.set(module, task.testCase.id);
    }
  }
  const waiting = new Map(plan.waiting.map((item) => [item.module, item]));
  const uncovered = new Set(plan.uncovered);
  const wire = input.changes.modules.flatMap(({ module }) => {
    if (uncovered.has(module)) {
      return [];
    }
    const task = inTask.get(module);
    if (task !== undefined) {
      return [{ module, caseId: task, why: "wired", waiting: false }];
    }
    const wait = waiting.get(module);
    return wait === undefined
      ? []
      : [{ module, caseId: wait.caseId, why: wait.why, waiting: true }];
  });
  return {
    since: input.changes.since,
    select,
    wire,
    spine: spineHits(input.changed),
  };
}

function git(root: string, args: string[]): { status: number; out: string } {
  const result = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf-8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return { status: result.status ?? 1, out: result.stdout ?? "" };
}

function changedPaths(root: string, since: string): string[] {
  const diff = git(root, ["diff", "--name-only", `${since}..HEAD`]);
  if (diff.status !== 0) {
    throw new Error(`git diff --name-only ${since}..HEAD failed`);
  }
  return diff.out.split("\n").filter((path) => path !== "");
}

/** `benchNeeds` for this checkout, since the last tag unless `since` says otherwise. */
export function readBenchNeeds(
  root: string,
  since = lastTag(root)
): BenchNeeds {
  return benchNeeds({
    cases: loadCases(root, MVP_MODULES),
    golden: MVP_MODULES,
    wired: wiredModules(join(root, REPORT_DIR)),
    changes: readChangeSet(root, loadModules(root), since),
    changed: changedPaths(root, since),
  });
}

/** The spine brief the rotation picks for this checkout. */
export function readSpineBrief(root: string): string | undefined {
  return spineBrief(benchBriefs(root), readBenchReports(root));
}

/**
 * The gate's `stale` for this checkout: what changed between a revision and HEAD, or
 * `undefined` when the revision is not an ancestor of HEAD. One git diff per revision.
 */
export function staleness(
  root: string
): (revision: string) => Staleness | undefined {
  const modules = loadModules(root);
  const seen = new Map<string, Staleness | undefined>();
  return (revision) => {
    if (seen.has(revision)) {
      return seen.get(revision);
    }
    let result: Staleness | undefined;
    if (
      git(root, ["merge-base", "--is-ancestor", revision, "HEAD"]).status === 0
    ) {
      const set = readChangeSet(root, modules, revision);
      result = {
        selectAll: set.selectAll.length > 0,
        modules: new Set(set.modules.map((change) => change.module)),
        spine: spineHits(changedPaths(root, revision)).length > 0,
      };
    }
    seen.set(revision, result);
    return result;
  };
}

/** One row of the stage table in `report.md`. */
export interface StageRow {
  stage: "selection" | "wiring" | "spine";
  ran: string;
  result: string;
  minutes: number;
  costUsd: number | "unknown";
  /** The stage's own report; empty when the stage did not run. */
  report: string;
}

export interface ReleaseHeader {
  revision: string;
  tree: "clean" | "dirty";
  run: string;
  agent: string[];
  since: string;
  /** Wall time of the whole run. */
  minutes: number;
}

function money(cost: number | "unknown"): string {
  return cost === "unknown" ? "unknown" : `$${cost.toFixed(2)}`;
}

/**
 * `report.md`: the header, the stage table, then each stage's report in turn, its title
 * one level down so the report has one top heading.
 */
export function formatReleaseReport(
  header: ReleaseHeader,
  stages: readonly StageRow[]
): string {
  const costs = stages.map((stage) => stage.costUsd);
  const total = costs.includes("unknown")
    ? "unknown"
    : Math.round(
        costs.reduce<number>(
          (sum, cost) => sum + (cost === "unknown" ? 0 : cost),
          0
        ) * 100
      ) / 100;
  return [
    "# Agent benchmark: release",
    "",
    "Stage: release",
    `Revision: ${header.revision}`,
    `Tree: ${header.tree}`,
    `Run: ${header.run}`,
    `Agent: ${header.agent.join(" ")}`,
    `Since: ${header.since}`,
    `Time: ${String(header.minutes)} min, wall time of the whole run`,
    `Cost: ${
      total === "unknown"
        ? "unknown (a stage did not report it)"
        : `$${total.toFixed(2)}, the sum of what each agent call reported`
    }`,
    "",
    "| Stage | Ran | Result | Minutes | Cost |",
    "|-------|-----|--------|---------|------|",
    ...stages.map(
      (stage) =>
        `| ${stage.stage} | ${stage.ran} | ${stage.result} | ${String(stage.minutes)} | ${money(stage.costUsd)} |`
    ),
    ...stages.flatMap((stage) =>
      stage.report === "" ? [] : ["", stage.report.trim().replace(/^# /, "## ")]
    ),
  ].join("\n");
}
