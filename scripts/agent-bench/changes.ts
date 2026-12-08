// The agent-facing change set since the last release tag (issue #431): which modules an
// owner's agent may now find or wire differently, and whether a discovery file changed.
// The selection stage runs the cases of these modules, and the wiring stage orders them by
// the size of their change.
//
// A module has an agent-facing change when a file under its `skills/` or `files/` changed,
// or its `registry-item.json` changed in more than its version pins. A module whose
// `dependsOn` names a changed module, directly or through another, counts as changed too.
//
// The decisions are pure functions over the diff, so `./changes.test.ts` runs them on
// fixtures; `readChangeSet` is the only part that calls git.
//
// Imports node: builtins and the gate beside it. Node 24 strips the types.

import { spawnSync } from "node:child_process";

import { selectAllHits } from "../bench-gate.ts";

/** One changed path and its changed lines, added plus deleted. */
export interface FileChange {
  path: string;
  lines: number;
}

/** A module descriptor's text at the tag and at HEAD; absent where the file is missing. */
export interface DescriptorPair {
  before?: string;
  after?: string;
}

export interface ModuleChange {
  module: string;
  /** Changed lines in the module's own agent-facing files; 0 when it changed only by `via`. */
  lines: number;
  /** The module's own agent-facing paths that changed. */
  paths: string[];
  /** The changed modules it depends on, directly or not, that make it count as changed. */
  via: string[];
}

export interface ChangeSet {
  /** The revision the diff starts from: the last `v*` tag. */
  since: string;
  /** The changed discovery files; any one runs every selection case. */
  selectAll: string[];
  /** Every module with an agent-facing change, sorted by name. */
  modules: ModuleChange[];
}

const AGENT_FACING = new Set(["skills", "files"]);

/** `modules/<name>/<part>/…` split into the module and its first folder or file. */
export function moduleOf(
  path: string
): { module: string; part: string } | undefined {
  const match = /^modules\/([^/]+)\/([^/]+)/.exec(path);
  return match ? { module: match[1] ?? "", part: match[2] ?? "" } : undefined;
}

/** `name@1.2.3` or `@scope/name@1.2.3` without its version. */
function packageName(spec: unknown): unknown {
  if (typeof spec !== "string") {
    return spec;
  }
  const at = spec.lastIndexOf("@");
  return at > 0 ? spec.slice(0, at) : spec;
}

/**
 * A descriptor with every version pin taken out: the `requires` ranges, the versions of
 * `dependencies` and `devDependencies`, and the `range` of a package-json patch. What
 * remains is what an agent reads to choose and wire the module.
 */
export function withoutPins(descriptor: unknown): unknown {
  if (
    typeof descriptor !== "object" ||
    descriptor === null ||
    Array.isArray(descriptor)
  ) {
    return descriptor;
  }
  const { requires: _requires, ...rest } = descriptor as Record<
    string,
    unknown
  >;
  for (const key of ["dependencies", "devDependencies"]) {
    const list = rest[key];
    if (Array.isArray(list)) {
      rest[key] = list.map(packageName);
    }
  }
  if (Array.isArray(rest.patches)) {
    rest.patches = rest.patches.map((patch: unknown) => {
      if (
        typeof patch === "object" &&
        patch !== null &&
        (patch as { kind?: unknown }).kind === "package-json-dependency"
      ) {
        const { range: _range, ...other } = patch as Record<string, unknown>;
        return other;
      }
      return patch;
    });
  }
  return rest;
}

/** True when the two descriptor texts differ in nothing but version pins. */
export function isPinOnly(before: string, after: string): boolean {
  try {
    return (
      JSON.stringify(withoutPins(JSON.parse(before))) ===
      JSON.stringify(withoutPins(JSON.parse(after)))
    );
  } catch {
    // A descriptor that does not parse is a change the agent sees.
    return false;
  }
}

/**
 * The modules with an agent-facing change. `files` is every changed path since the tag,
 * `descriptors` holds the two texts of each changed `registry-item.json`, and `modules`
 * is the module graph at HEAD; a module missing from it was removed and is left out.
 */
export function agentFacingChanges(input: {
  files: readonly FileChange[];
  descriptors: ReadonlyMap<string, DescriptorPair>;
  modules: readonly { name: string; dependsOn: readonly string[] }[];
}): ModuleChange[] {
  const present = new Set(input.modules.map((info) => info.name));
  const own = new Map<string, { lines: number; paths: string[] }>();
  const add = (module: string, file: FileChange): void => {
    const entry = own.get(module) ?? { lines: 0, paths: [] };
    entry.lines += file.lines;
    entry.paths.push(file.path);
    own.set(module, entry);
  };
  for (const file of input.files) {
    const where = moduleOf(file.path);
    if (where === undefined || !present.has(where.module)) {
      continue;
    }
    if (where.part === "registry-item.json") {
      const pair = input.descriptors.get(where.module) ?? {};
      if (
        pair.before === undefined ||
        pair.after === undefined ||
        !isPinOnly(pair.before, pair.after)
      ) {
        add(where.module, file);
      }
    } else if (AGENT_FACING.has(where.part)) {
      add(where.module, file);
    }
  }

  const dependents = new Map<string, string[]>();
  for (const info of input.modules) {
    for (const dependency of info.dependsOn) {
      dependents.set(dependency, [
        ...(dependents.get(dependency) ?? []),
        info.name,
      ]);
    }
  }
  const via = new Map<string, Set<string>>();
  for (const changed of own.keys()) {
    const queue = [...(dependents.get(changed) ?? [])];
    const seen = new Set<string>();
    while (queue.length > 0) {
      const name = queue.shift() ?? "";
      if (seen.has(name) || name === changed) {
        continue;
      }
      seen.add(name);
      via.set(name, (via.get(name) ?? new Set()).add(changed));
      queue.push(...(dependents.get(name) ?? []));
    }
  }

  return [...new Set([...own.keys(), ...via.keys()])]
    .toSorted()
    .map((module): ModuleChange => ({
      module,
      lines: own.get(module)?.lines ?? 0,
      paths: own.get(module)?.paths ?? [],
      via: [...(via.get(module) ?? [])].toSorted(),
    }));
}

/** `git diff --numstat` output as paths and changed lines; a binary file counts as 1. */
export function parseNumstat(output: string): FileChange[] {
  return output.split("\n").flatMap((line) => {
    const [added, deleted, ...rest] = line.split("\t");
    const path = rest.join("\t");
    if (path === "" || added === undefined || deleted === undefined) {
      return [];
    }
    const lines =
      added === "-" || deleted === "-" ? 1 : Number(added) + Number(deleted);
    return [{ path, lines }];
  });
}

function git(root: string, args: string[]): string | undefined {
  const result = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf-8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return result.status === 0 ? result.stdout : undefined;
}

/** The last `v*` tag reachable from HEAD, as `release-preflight` reads it. */
export function lastTag(root: string): string {
  const tag = git(root, ["describe", "--tags", "--match=v*", "--abbrev=0"]);
  if (tag === undefined || tag.trim() === "") {
    throw new Error("no v* tag is reachable from HEAD");
  }
  return tag.trim();
}

/**
 * The change set between `since` (the last tag by default) and HEAD, the range the
 * release preflight reads. Uncommitted work is not in it.
 */
export function readChangeSet(
  root: string,
  modules: readonly { name: string; dependsOn: readonly string[] }[],
  since = lastTag(root)
): ChangeSet {
  const numstat = git(root, [
    "diff",
    "--numstat",
    "--no-renames",
    `${since}..HEAD`,
  ]);
  if (numstat === undefined) {
    throw new Error(`git diff ${since}..HEAD failed`);
  }
  const files = parseNumstat(numstat);
  const descriptors = new Map<string, DescriptorPair>();
  for (const { path } of files) {
    const where = moduleOf(path);
    if (where?.part === "registry-item.json") {
      descriptors.set(where.module, {
        before: git(root, ["show", `${since}:${path}`]),
        after: git(root, ["show", `HEAD:${path}`]),
      });
    }
  }
  return {
    since,
    selectAll: selectAllHits(files.map((file) => file.path)),
    modules: agentFacingChanges({ files, descriptors, modules }),
  };
}
