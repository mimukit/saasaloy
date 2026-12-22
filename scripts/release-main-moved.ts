// Decides whether the `release` job may go on when `main` moved after the `preflight` job
// (ADR 0080). The preflight ran the gate and the smoke on one commit, and the owner's
// approval can take minutes, so a plan, a QA plan or a research report often lands in that
// wait. Before ADR 0080 any such commit stopped the release and spent the owner's approval.
//
// A move is safe when the checked commit is an ancestor of `main` and every path that
// changed since it is release-neutral: a path no release ships and no gate reads as code.
// That is `docs/` outside `docs/wiki/`, and the repository's own agent skills in `.agents/`.
// `docs/wiki/` is not neutral, because the site deploys it at the tag. Everything else,
// `packages/`, `modules/`, `apps/`, `scripts/`, `llms.txt` and the root config included, is
// not neutral, because the gate or the tarball reads it.
//
// Two callers: the first step of the `release` job in `.github/workflows/release.yml`, as
// `node scripts/release-main-moved.ts <checked sha>`, and the release preflight, which
// imports `checkMovedMain`. Only node: builtins, because the workflow runs this before
// `pnpm install`.

import { spawnSync } from "node:child_process";

/** Paths under these prefixes ship in no release and feed no gate as code. */
export const NEUTRAL_PREFIXES = ["docs/", ".agents/"] as const;

/** Paths under these prefixes ship, even though a neutral prefix covers them. */
export const SHIPPED_PREFIXES = ["docs/wiki/"] as const;

/** Whether a change to the repo-relative `path` leaves the release unchanged. */
export function isReleaseNeutral(path: string): boolean {
  if (SHIPPED_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    return false;
  }
  return NEUTRAL_PREFIXES.some((prefix) => path.startsWith(prefix));
}

export interface MovedMainInput {
  /** The full SHA the `preflight` job checked. */
  checked: string;
  /** The full SHA of `main` now. */
  head: string;
  /** Whether `checked` is an ancestor of `head`. */
  isAncestor: boolean;
  /** The repo-relative paths that differ between `checked` and `head`. */
  changed: readonly string[];
}

export type MovedMainVerdict =
  | { ok: true; moved: boolean; message: string }
  | { ok: false; message: string };

/** The decision, as a pure function of what git reported. */
export function movedMainVerdict(input: MovedMainInput): MovedMainVerdict {
  const { checked, head, isAncestor, changed } = input;
  if (checked === head) {
    return {
      ok: true,
      moved: false,
      message: `main is ${head}, the commit the preflight checked`,
    };
  }
  if (!isAncestor) {
    return {
      ok: false,
      message:
        `origin/main moved from ${checked} to ${head}, and ${checked} is not an ancestor of it.\n` +
        "  Start the release again.",
    };
  }
  const shipped = changed.filter((path) => !isReleaseNeutral(path));
  if (shipped.length > 0) {
    return {
      ok: false,
      message: [
        `origin/main moved from ${checked} to ${head}, and the move changes what the release ships:`,
        ...shipped.map((path) => `    ${path}`),
        "  Start the release again, so the preflight checks the new commit.",
      ].join("\n"),
    };
  }
  return {
    ok: true,
    moved: true,
    message:
      `main moved from ${checked} to ${head}, and only release-neutral paths changed ` +
      `(${changed.length} file(s) under ${NEUTRAL_PREFIXES.join(" or ")}, outside ${SHIPPED_PREFIXES.join(", ")})`,
  };
}

function git(cwd: string, args: string[]): { status: number; stdout: string } {
  const result = spawnSync("git", args, { cwd, encoding: "utf-8" });
  if (result.error) {
    throw result.error;
  }
  return { status: result.status ?? 1, stdout: result.stdout };
}

/** Reads git in `cwd` and decides whether `checked` still stands for `head`. */
export function checkMovedMain(
  cwd: string,
  checked: string,
  head: string
): MovedMainVerdict {
  if (!/^[0-9a-f]{40}$/.test(checked)) {
    return {
      ok: false,
      message: `The checked commit '${checked}' is not a full 40-character SHA.`,
    };
  }
  if (checked === head) {
    return movedMainVerdict({ checked, head, isAncestor: true, changed: [] });
  }
  const ancestor = git(cwd, ["merge-base", "--is-ancestor", checked, head]);
  if (ancestor.status > 1) {
    return {
      ok: false,
      message: `git merge-base could not compare ${checked} with ${head}.`,
    };
  }
  const isAncestor = ancestor.status === 0;
  const diff = isAncestor
    ? git(cwd, ["diff", "--name-only", "--no-renames", checked, head])
    : { status: 0, stdout: "" };
  if (diff.status !== 0) {
    return {
      ok: false,
      message: `git diff could not list the changes from ${checked} to ${head}.`,
    };
  }
  const changed = diff.stdout.split("\n").filter((line) => line !== "");
  return movedMainVerdict({ checked, head, isAncestor, changed });
}

if (import.meta.main) {
  const checked = (process.argv[2] ?? "").trim();
  const head = git(process.cwd(), ["rev-parse", "origin/main"]).stdout.trim();
  const verdict = checkMovedMain(process.cwd(), checked, head);
  if (verdict.ok) {
    console.log(verdict.message);
  } else {
    console.error(verdict.message);
    process.exitCode = 1;
  }
}
