// Which results a release calls for from the agent benchmark, and which report covers it
// (plan 0134, "Phase 5"; ADR 0074). `scripts/release-preflight.ts` calls it, and prints a
// warning when a result is missing or failed. The benchmark is on demand: the check never
// blocks a release.
//
// The rule. From the changes since the last tag, a release calls for:
//   - a selection result for each case that `--select changed` picks;
//   - a wiring result for each module that `--wire changed --max 6` picks. A module the
//     limit leaves waiting is covered by a report that lists it under `## Waiting`, so the
//     rotation of "never wired first" cannot ask for a module no release run will wire;
//   - a spine result for one brief, only when a spine path changed: a file of a skill in
//     `SPINE_SKILLS` or of the unattended CLI contract.
// A module change never calls for a spine build, and a change to another base skill calls
// for nothing.
//
// The definitions:
//   - A report: a file in `docs/research/` named `REPORT_NAME`. It holds `select.md`,
//     `wire.md` or `score.md` blocks of `scripts/agent-bench.ts`, one stage each, or the
//     `report.md` of `--release`, which holds all three. A block starts at its
//     `Stage: select`, `Stage: wire` or `Brief:` line.
//   - A result covers the release when its block's revision is an ancestor of HEAD and no
//     change between that revision and HEAD would call for it again: for a selection
//     case, no select-all path and no change to one of its modules; for a wiring module, no
//     change to that module; for the spine, no spine path. The newest covering result
//     decides, and a FAIL in it is a problem.
//
// Imports node: builtins only, so `scripts/agent-bench/changes.ts` can import the path
// lists. Node 24 strips the types.

import { readdirSync } from "node:fs";
import { join } from "node:path";

/** The base template's skills folder. */
export const BASE_SKILLS = "packages/cli/templates/base/_agents/skills/";

/** The files that hold the CLI's unattended contract (ADR 0046). */
export const UNATTENDED_CLI_CONTRACT = [
  "packages/cli/src/lib/prompts.ts",
  "packages/cli/src/lib/tui.ts",
  "packages/cli/src/lib/exit.ts",
  "packages/cli/src/lib/json-output.ts",
  "packages/cli/src/commands/env.ts",
  "packages/cli/src/commands/list.ts",
] as const;

/**
 * The base skills an interview build runs from the first sentence to the seeded app. A
 * change to one of them, or to the unattended CLI contract, calls for a spine build.
 */
export const SPINE_SKILLS = [
  "saasaloy-setup",
  "saasaloy-build",
  "saasaloy-feature",
  "saasaloy-landing-copy",
  "saasaloy-design",
] as const;

/**
 * The discovery files: a change to one changes how an agent finds every module, so it
 * runs every selection case. An entry that ends in `/` covers its whole folder.
 */
export const SELECT_ALL_PATHS = [
  "packages/cli/templates/base/AGENTS.md",
  "packages/cli/templates/base/_agents/skills/saasaloy-setup/",
  "llms.txt",
  "packages/cli/src/commands/list.ts",
] as const;

/** The changed paths that are discovery files. */
export function selectAllHits(changed: readonly string[]): string[] {
  return changed.filter((path) =>
    SELECT_ALL_PATHS.some((entry) =>
      entry.endsWith("/") ? path.startsWith(entry) : path === entry
    )
  );
}

/** The changed paths that call for a spine build. */
export function spineHits(changed: readonly string[]): string[] {
  const contract = new Set<string>(UNATTENDED_CLI_CONTRACT);
  const skills = SPINE_SKILLS.map((name) => `${BASE_SKILLS}${name}/`);
  return changed.filter(
    (path) =>
      contract.has(path) || skills.some((prefix) => path.startsWith(prefix))
  );
}

/** The benchmark briefs: the folders under `scripts/agent-bench/briefs/`, sorted. */
export function benchBriefs(root: string): string[] {
  return readdirSync(join(root, "scripts", "agent-bench", "briefs"), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();
}

/** Where reports live, and their file name. */
export const REPORT_DIR = join("docs", "research");
export const REPORT_NAME =
  /^\d{4}-research-agent-bench-[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.md$/;

export type Verdict = "PASS" | "FAIL";

/** A `select.md` block of a report. */
export interface SelectBlock {
  revision?: string;
  rows: { id: string; verdict: Verdict; detail: string }[];
}

/** A `wire.md` block of a report. */
export interface WireBlock {
  revision?: string;
  rows: { modules: string[]; id: string; verdict: Verdict; detail: string }[];
  /** The modules under `## Waiting`. */
  waiting: string[];
}

/** A `score.md` block of a report: one spine build. */
export interface SpineBlock {
  brief: string;
  mode?: string;
  revision?: string;
  /** Each FAIL line, as written. */
  fails: string[];
}

export interface BenchReport {
  file: string;
  select: SelectBlock[];
  wire: WireBlock[];
  spine: SpineBlock[];
}

/** One block of a report's text, before its rows are read. */
export interface RawBlock {
  kind: "select" | "wire" | "spine";
  /** The brief, for a spine block. */
  brief?: string;
  text: string;
}

/**
 * The report split into stage blocks. A block runs from its `Stage: select`,
 * `Stage: wire` or `Brief:` line to the next one; text before the first block, such as the
 * `--release` header and its stage table, belongs to none.
 */
export function splitBlocks(text: string): RawBlock[] {
  const blocks: { kind: RawBlock["kind"]; brief?: string; lines: string[] }[] =
    [];
  for (const line of text.split(/\r?\n/)) {
    const stage = /^Stage:\s*(select|wire)\s*$/.exec(line)?.[1];
    const brief = /^Brief:\s*(\S+)\s*$/.exec(line)?.[1];
    if (stage === "select" || stage === "wire") {
      blocks.push({ kind: stage, lines: [line] });
    } else if (brief === undefined) {
      blocks.at(-1)?.lines.push(line);
    } else {
      blocks.push({ kind: "spine", brief, lines: [line] });
    }
  }
  return blocks.map(({ kind, brief, lines }) => ({
    kind,
    ...(brief === undefined ? {} : { brief }),
    text: lines.join("\n"),
  }));
}

const FAIL_ROW = /\|\s*FAIL\s*\|/;

/** A spine block's mode, revision and FAIL lines. */
export function parseSpineBlock(brief: string, text: string): SpineBlock {
  const block: SpineBlock = { brief, fails: [] };
  for (const line of text.split(/\r?\n/)) {
    const mode = /^Mode:\s*(\S+)\s*$/.exec(line)?.[1];
    if (mode !== undefined && block.mode === undefined) {
      block.mode = mode;
    }
    const revision = /^Revision:\s*([0-9a-f]{7,40})\s*$/.exec(line)?.[1];
    if (revision !== undefined && block.revision === undefined) {
      block.revision = revision;
    }
    if (FAIL_ROW.test(line) || /^FAIL\b/.test(line)) {
      block.fails.push(line);
    }
  }
  return block;
}

/**
 * What changed between a result's revision and HEAD, as far as coverage asks: whether a
 * select-all path changed, which modules had an agent-facing change, and whether a spine
 * path changed. `undefined` when the revision is not an ancestor of HEAD.
 */
export interface Staleness {
  selectAll: boolean;
  modules: ReadonlySet<string>;
  spine: boolean;
}

/** What the release calls for, from the change set since the last tag. */
export interface BenchNeeds {
  since: string;
  /** The cases `--select changed` picks, with their expected modules. */
  select: { id: string; modules: readonly string[]; why: string }[];
  /** Each changed module with a wiring case; `waiting` when `--max 6` leaves it out. */
  wire: { module: string; caseId: string; why: string; waiting: boolean }[];
  /** The changed spine paths; empty when no spine build is called for. */
  spine: string[];
}

export interface BenchmarkCheck {
  /** What the release calls for, one line each; empty means no run is suggested. */
  needed: string[];
  /** The reports whose results cover the release. */
  cleared: string[];
  /** Why a run is suggested; empty when none is. */
  problems: string[];
  /** The brief a spine build would run, when one is called for. */
  spineBrief?: string;
}

function listed(items: readonly string[], limit = 8): string {
  return items.length > limit
    ? `${items.slice(0, limit).join(", ")} and ${String(items.length - limit)} more`
    : items.join(", ");
}

/**
 * The blocks of one kind whose revision is an ancestor of HEAD, newest first, each with
 * its file and what changed since it.
 */
function covering<T extends { revision?: string }>(
  reports: readonly BenchReport[],
  blocksOf: (report: BenchReport) => readonly T[],
  stale: (revision: string) => Staleness | undefined
): { file: string; block: T; staleness: Staleness }[] {
  return reports
    .toSorted((a, b) => b.file.localeCompare(a.file))
    .flatMap((report) =>
      blocksOf(report)
        .toReversed()
        .flatMap((block) => {
          const staleness =
            block.revision === undefined ? undefined : stale(block.revision);
          return staleness === undefined
            ? []
            : [{ file: report.file, block, staleness }];
        })
    );
}

/**
 * The spine brief to run: the one whose newest interview-mode spine result is the oldest.
 * A brief with no spine result counts as oldest, and a tie goes to the first name.
 */
export function spineBrief(
  briefs: readonly string[],
  reports: readonly BenchReport[]
): string | undefined {
  const newest = new Map<string, string>();
  for (const report of reports) {
    for (const block of report.spine) {
      const seen = newest.get(block.brief);
      if (
        block.mode === "interview" &&
        (seen === undefined || report.file > seen)
      ) {
        newest.set(block.brief, report.file);
      }
    }
  }
  return briefs.toSorted((a, b) => {
    const left = newest.get(a) ?? "";
    const right = newest.get(b) ?? "";
    return left.localeCompare(right) || a.localeCompare(b);
  })[0];
}

export function checkBenchmark(input: {
  needs: BenchNeeds;
  reports: readonly BenchReport[];
  briefs: readonly string[];
  stale: (revision: string) => Staleness | undefined;
}): BenchmarkCheck {
  const { needs, reports, stale } = input;
  const needed: string[] = [];
  const cleared = new Set<string>();
  const problems: string[] = [];

  if (needs.select.length > 0) {
    needed.push(
      `selection: ${String(needs.select.length)} case(s) (${listed(needs.select.map((c) => c.id))})`
    );
    const missing: string[] = [];
    for (const need of needs.select) {
      let found = false;
      for (const { file, block, staleness } of covering(
        reports,
        (report) => report.select,
        stale
      )) {
        const row = block.rows.find((entry) => entry.id === need.id);
        if (
          row === undefined ||
          staleness.selectAll ||
          need.modules.some((module) => staleness.modules.has(module))
        ) {
          continue;
        }
        found = true;
        if (row.verdict === "FAIL") {
          problems.push(`${file}: selection ${need.id} FAIL: ${row.detail}`);
        } else {
          cleared.add(file);
        }
        break;
      }
      if (!found) {
        missing.push(need.id);
      }
    }
    if (missing.length > 0) {
      problems.push(
        `no covering selection result for ${String(missing.length)} case(s): ${listed(missing)}`
      );
    }
  }

  if (needs.wire.length > 0) {
    const picked = needs.wire.filter((need) => !need.waiting);
    const waiting = needs.wire.length - picked.length;
    needed.push(
      `wiring: ${listed(picked.map((need) => need.module))}${waiting > 0 ? `, and ${String(waiting)} module(s) past --max 6 to list as waiting` : ""}`
    );
    const missing: string[] = [];
    for (const need of needs.wire) {
      let found = false;
      for (const { file, block, staleness } of covering(
        reports,
        (report) => report.wire,
        stale
      )) {
        if (staleness.modules.has(need.module)) {
          continue;
        }
        const row = block.rows.find((entry) =>
          entry.modules.includes(need.module)
        );
        if (row === undefined && !block.waiting.includes(need.module)) {
          continue;
        }
        found = true;
        if (row?.verdict === "FAIL") {
          problems.push(
            `${file}: wiring ${need.module} (${row.id}) FAIL: ${row.detail}`
          );
        } else {
          cleared.add(file);
        }
        break;
      }
      if (!found) {
        missing.push(need.module);
      }
    }
    if (missing.length > 0) {
      problems.push(
        `no covering wiring result for ${String(missing.length)} module(s): ${listed(missing)}`
      );
    }
  }

  let brief: string | undefined;
  if (needs.spine.length > 0) {
    brief = spineBrief(input.briefs, reports);
    needed.push(
      `spine: ${listed(needs.spine, 5)} changed; one interview build of ${brief ?? "a brief"}`
    );
    let found: { file: string; block: SpineBlock } | undefined;
    for (const entry of covering(reports, (report) => report.spine, stale)) {
      if (entry.block.mode === "interview" && !entry.staleness.spine) {
        found = entry;
        break;
      }
    }
    if (found === undefined) {
      problems.push("no covering spine result (an interview build of a brief)");
    } else if (found.block.fails.length > 0) {
      const { file, block } = found;
      problems.push(
        ...block.fails.map(
          (line) => `${file}: spine ${block.brief}: ${line.trim()}`
        )
      );
    } else {
      cleared.add(found.file);
    }
  }

  return {
    needed,
    cleared: problems.length === 0 ? [...cleared].toSorted() : [],
    problems,
    ...(brief === undefined ? {} : { spineBrief: brief }),
  };
}

/** The warning to print when a run is suggested. */
export function benchmarkMessage(check: BenchmarkCheck): string {
  return [
    "this release calls for agent benchmark results:",
    ...check.needed.map((line) => `  ${line}`),
    "and no report in docs/research/ covers them:",
    ...check.problems.map((problem) => `  ${problem}`),
    "  The release may go on. To run the benchmark on demand, run",
    "  `node scripts/agent-bench.ts --release --agent claude`, and copy its report.md",
    "  into docs/research/ as NNNN-research-agent-bench-<slug>-YYYY-MM-DD.md.",
    '  CONTRIBUTING.md, "The agent benchmark", has the rule.',
  ].join("\n");
}
