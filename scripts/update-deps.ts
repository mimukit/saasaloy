// Maintainer dependency-update workflow for the files pnpm's own tooling can't see:
// the base-template package.jsons and the module descriptors. Inside a descriptor that
// means three sites, not two: `dependencies[]`, `devDependencies[]`, and the `range` on a
// `package-json-dependency` patch, which is how a module pins a dep into a workspace
// another module scaffolded. These ship dependency
// versions to downstream projects but aren't pnpm workspace members, so `pnpm outdated`
// / `pnpm update` never touch them. This script is the one place their versions are
// selected (ADR 0016). It applies no release-age cooldown: a maintainer runs it by hand
// and picks each bump, and `pnpm deps:verify` installs and builds the result.
//
//   pnpm deps:update  → grouped report → interactive select + confirm → rewrite to
//                       the resolved exact versions. This is the human workflow: in a
//                       TTY it always shows the picker (eligible within-major bumps
//                       pre-checked; majors listed in their own group, unchecked) and
//                       asks to confirm before writing. `--yes` (or a non-TTY) skips
//                       the prompts and applies every eligible bump.
//   pnpm deps:check   → read-only drift report that exits non-zero on actionable drift
//                       (this script with --check); the scheduled `modules` workflow runs it.
//   --dry-run         → print the report and the "would update" preview, then stop. Never
//                       opens the picker and never writes — a pure preview of a default apply.
//
// Node 24: node:fs + global fetch for the resolver. The terminal UI reuses the CLI's
// own stack — @clack/prompts + picocolors (root devDependencies) — for a grouped,
// semver-colored report, an interactive group-picker, and a confirm step. Maintainer-
// only; never shipped to consumers, so the dep cost stays off the published surface
// (ADR 0016 / plan Phase 7). Writes go through jsonc-parser (also a root devDependency)
// so an edit lands on one line instead of reserializing the whole document (#93).
//
// Resolver policy (ADR 0016) lives in `dependency-policy.ts` as pure functions over a
// packument, a clock value, and the flags. This file owns everything around it: the
// npm fetch, the report, the picker, and the writes. Each manifest resolves independently from npm.
//
// The Expo SDK group covers every manifest that declares `expo`: each package the pinned
// SDK lists takes the version its `bundledNativeModules.json` names, read from the `expo`
// tarball on the npm registry. Crossing to a new SDK is an `expo` major, so it is opt-in.
//
// The `github-actions` group covers the third thing pnpm cannot see: the `uses:` lines of
// the workflows this repo ships (`modules/*/files/**` and the base template). Each one
// pins a commit SHA with a `# vX.Y.Z` comment, and the group resolves each tag to its SHA
// through the GitHub API (set GITHUB_TOKEN or GH_TOKEN to lift the anonymous rate limit).
// The repo's own `.github/` workflows stay on tags and are not scanned.
//
// TypeScript, run directly by Node 24's type stripping — there is no build step. The
// types are checked by `pnpm typecheck` through tsconfig.scripts.json (#54).

import { readFile, writeFile, readdir } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  intro,
  outro,
  note,
  log,
  spinner,
  groupMultiselect,
  confirm,
  isCancel,
  cancel,
} from "@clack/prompts";
import type { Option } from "@clack/prompts";
import { applyEdits, modify } from "jsonc-parser";
import type { FormattingOptions, JSONPath } from "jsonc-parser";
import pc from "picocolors";
import {
  ACTIONABLE,
  classifySpec,
  cmp,
  evaluateDependency,
  evaluateSdkDependency,
  parseSemver,
  planExpoSdk,
  specMajor,
} from "./dependency-policy.ts";
import type {
  Evaluation,
  ExpoSdkList,
  ExpoSdkPlan,
  Packument,
  PolicyCandidate,
  Resolved,
  SpecKind,
  Status,
} from "./dependency-policy.ts";

const root = resolve(import.meta.dirname, "..");

// --- Types -------------------------------------------------------------------
// Everything read from outside this script — npm packuments, package.jsons, module
// descriptors — arrives as `unknown` and is narrowed at the point of use. The shapes
// below describe only the thin slice actually consumed; every unrecognized key rides
// through untouched on write-back.

/** The one guard every external-JSON site funnels through. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A manifest declares deps in `dependencies` / `devDependencies` only, but a
// `package-json-dependency` patch may name any of the four package.json sections, so the
// bucket type covers all four. DEP_BUCKETS stays the two a manifest itself can declare.
type DepBucket =
  | "dependencies"
  | "devDependencies"
  | "peerDependencies"
  | "optionalDependencies";
const DEP_BUCKETS: readonly DepBucket[] = ["dependencies", "devDependencies"];

function isDepBucket(value: unknown): value is DepBucket {
  return (
    value === "dependencies" ||
    value === "devDependencies" ||
    value === "peerDependencies" ||
    value === "optionalDependencies"
  );
}

/** One scannable dependency lifted out of a manifest. */
export interface Dep {
  bucket: DepBucket;
  name: string;
  spec: string;
  kind: SpecKind;
  /**
   * Index into a descriptor's `patches` array when the version lives on a
   * `package-json-dependency` patch rather than in a dependency bucket. `undefined` for
   * every bucket-declared dep, which is the common case.
   */
  patchIndex?: number;
  /** The `file` a `package-json-dependency` patch writes into. */
  patchFile?: string;
}

/**
 * Identity of a (manifest, dep) pair for de-duplication. The patch index is part of it:
 * a descriptor may declare `foo` in `dependencies[]` AND patch `foo` into another
 * workspace's package.json, and those are two independent pins to bump.
 */
function depKey(file: string, dep: Dep): string {
  const source =
    dep.patchIndex === undefined ? "bucket" : `patch:${dep.patchIndex}`;
  return `${file} ${source} ${dep.bucket} ${dep.name}`;
}

export type ManifestKind = "package-json" | "registry-item";

/** A discovered manifest, before it has been read. */
interface ManifestFile {
  file: string;
  kind: ManifestKind;
}

/**
 * A manifest that has been read: its source bytes, its parsed document, and its
 * scannable deps.
 *
 * `json` is read-only scan input. Nothing writes through it. The write pass edits
 * `raw` as text with jsonc-parser, because re-serializing the parsed document reflows
 * every compact one-line array a hand-authored descriptor holds (issue #93).
 */
export interface Manifest extends ManifestFile {
  /** The file's bytes exactly as read. The write pass edits this string. */
  raw: string;
  json: Record<string, unknown>;
  deps: Dep[];
}

/** One resolved (manifest, dep) pair — the unit the report and the picker render. */
export interface Row {
  manifest: Manifest;
  dep: Dep;
  resolved: Resolved | null;
  status: Status;
  /** What the policy is willing to write for this row; empty when unresolved. */
  candidates: PolicyCandidate[];
  error?: string;
  /** The `expo` version whose SDK list decided this row; set only in the Expo SDK group. */
  sdk?: string;
}

/** A (manifest, dep) pair awaiting registry resolution. */
interface Job {
  manifest: Manifest;
  dep: Dep;
}

/** One proposed write. */
export interface Candidate {
  row: Row;
  target: string;
  kind: "primary" | "major";
  group: string;
}

export type SemverLevel = "major" | "minor" | "patch" | "none";

/** Which report section a row renders under. */
type GroupKey =
  | "major"
  | "minor"
  | "patch"
  | "migration"
  | "major-available"
  | "expo-sdk"
  | "unresolved"
  | "up-to-date";

/** A picocolors formatter, as this script uses them. */
type Colorize = (text: string) => string;

// --- CLI flags ---------------------------------------------------------------
const argv = process.argv.slice(2);
const flags = {
  allowMajor: argv.includes("--allow-major"),
  check: argv.includes("--check"),
  dryRun: argv.includes("--dry-run"),
  yes: argv.includes("--yes") || argv.includes("-y"),
};
const KNOWN = new Set(["--check", "--allow-major", "--dry-run", "--yes", "-y"]);
const unknown = argv.filter((a) => a.startsWith("-") && !KNOWN.has(a));
if (unknown.length > 0) {
  console.error(`Unknown flag(s): ${unknown.join(", ")}`);
  console.error(
    "usage: update-deps.ts [--check] [--allow-major] [--dry-run] [--yes|-y]"
  );
  process.exit(2);
}

// --- Skip rules: specs that aren't resolvable npm registry versions ----------
// A dep is skipped when its NAME is an internal workspace package or its VERSION
// spec is a non-registry protocol — pnpm owns those, not this tool.
function isSkippedName(name: string): boolean {
  return name.startsWith("@repo/");
}
function isSkippedSpec(spec: string): boolean {
  return (
    spec.startsWith("workspace:") ||
    spec.startsWith("catalog:") ||
    spec.startsWith("link:") ||
    spec.startsWith("file:") ||
    spec.includes("{{") // template token like {{PROJECT_NAME}}
  );
}

// --- npm registry resolution -------------------------------------------------
// Cache the in-flight PROMISE (not just the resolved value): with parallel resolution the
// same package can be requested by several manifests at once, and caching the promise means
// they share a single fetch instead of racing duplicates.
const registryCache = new Map<string, Promise<Packument>>();

// Narrow the packument once, at the boundary: a missing or malformed `versions` becomes
// an empty map, which is exactly what the resolver's `?? {}` produced before.
function toPackument(doc: unknown): Packument {
  return {
    versions: isRecord(doc) && isRecord(doc.versions) ? doc.versions : {},
  };
}

function fetchPackument(name: string): Promise<Packument> {
  const cached = registryCache.get(name);
  if (cached) {
    return cached;
  }
  const p = (async (): Promise<Packument> => {
    const url = `https://registry.npmjs.org/${name.replace("/", "%2F")}`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`registry ${res.status} for ${name}`);
    }
    return toPackument(await res.json());
  })();
  registryCache.set(name, p);
  return p;
}

// Run an async fn over items with bounded concurrency, preserving input order in the
// results array. Resolves the whole dependency set far faster than a serial loop while
// keeping npm from seeing a burst of hundreds of simultaneous requests.
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = Array.from<R>({ length: items.length });
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      // `i < items.length` on a densely built array, so the element is always present.
      results[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker)
  );
  return results;
}

// --- Manifest discovery ------------------------------------------------------
// Three "invisible" manifest classes, structured as globs so the third (scaffolded
// module workspaces) is already wired even though no create-module scaffold ships a
// package.json yet.
async function walk(
  dir: string,
  match: (file: string) => boolean,
  out: string[]
): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out; // directory doesn't exist (e.g. empty modules/) — nothing to scan
  }
  for (const entry of entries) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") {
        continue;
      }
      await walk(abs, match, out);
    } else if (match(abs)) {
      out.push(abs);
    }
  }
  return out;
}

export async function discoverManifests(): Promise<ManifestFile[]> {
  const manifests: ManifestFile[] = [];

  // Class 1: base template package.jsons (object-form deps/devDeps).
  for (const file of await walk(
    join(root, "packages/cli/templates/base"),
    (f) => f.endsWith("package.json"),
    []
  )) {
    manifests.push({ file, kind: "package-json" });
  }

  // Class 2: module descriptors (array-form dependencies[]/devDependencies[]).
  for (const file of await walk(
    join(root, "modules"),
    (f) => f.endsWith("registry-item.json"),
    []
  )) {
    manifests.push({ file, kind: "registry-item" });
  }

  // Class 3: scaffolded module workspace package.jsons (object-form). No-op until a
  // create-module scaffold ships one, but the glob is wired now.
  for (const file of await walk(
    join(root, "modules"),
    (f) => f.endsWith("package.json") && f.includes(join("", "files", "")),
    []
  )) {
    manifests.push({ file, kind: "package-json" });
  }

  return manifests;
}

// Read a manifest into the record the rest of the run carries: the discovered
// { file, kind }, the source bytes, the parsed document, and the scannable deps as a
// flat list of { bucket, name, spec, kind }. `bucket` is "dependencies" |
// "devDependencies". The bytes are kept because the write pass edits them as text; one
// read per file also means no window in which the file changes between read and write.
export async function readManifestDeps(
  manifest: ManifestFile
): Promise<Manifest> {
  const raw = await readFile(manifest.file, "utf-8");
  const parsed: unknown = JSON.parse(raw);
  const json = isRecord(parsed) ? parsed : {};
  const deps: Dep[] = [];

  // A missing bucket is normal — a manifest need not declare both. A bucket that IS
  // present but has the wrong shape is a malformed manifest, and skipping it would silently
  // drop every dep it holds out of the update sweep, so it fails the run loudly (exit 2).
  const pushObject = (bucket: DepBucket) => {
    const map = json[bucket];
    if (map === undefined || map === null) {
      return;
    }
    if (!isRecord(map)) {
      throw new Error(
        `${manifest.file}: "${bucket}" must be an object of name → version`
      );
    }
    for (const [name, value] of Object.entries(map)) {
      const spec = String(value);
      if (isSkippedName(name) || isSkippedSpec(spec)) {
        continue;
      }
      deps.push({ bucket, kind: classifySpec(spec), name, spec });
    }
  };
  const pushArray = (bucket: DepBucket) => {
    const arr = json[bucket];
    if (arr === undefined || arr === null) {
      return;
    }
    if (!Array.isArray(arr)) {
      throw new TypeError(
        `${manifest.file}: "${bucket}" must be an array of "name@version" entries`
      );
    }
    for (const value of arr) {
      const entry = String(value);
      const at = entry.lastIndexOf("@");
      const name = at > 0 ? entry.slice(0, at) : entry;
      const spec = at > 0 ? entry.slice(at + 1) : "";
      if (isSkippedName(name) || isSkippedSpec(spec)) {
        continue;
      }
      deps.push({ bucket, kind: classifySpec(spec), name, spec });
    }
  };

  // A descriptor's THIRD dependency site: a `package-json-dependency` patch, which writes
  // a version into a package.json some OTHER module scaffolded. It is the only way a
  // module can pin a dep into a workspace it does not own (`database-postgres` putting
  // `postgres` into packages/db), so a version parked
  // here is shipped to downstream projects exactly like a `dependencies[]` entry — and
  // would otherwise never reach the update sweep this script exists to run (ADR 0016).
  const pushPatches = () => {
    const patches = json.patches;
    if (patches === undefined || patches === null) {
      return;
    }
    if (!Array.isArray(patches)) {
      throw new TypeError(`${manifest.file}: "patches" must be an array`);
    }
    for (const [patchIndex, patch] of patches.entries()) {
      if (!isRecord(patch) || patch.kind !== "package-json-dependency") {
        continue;
      }
      const { section, name, range } = patch;
      // A malformed patch fails the run loudly rather than dropping its pin: the applier
      // would reject it too, and skipping it here is how a version goes ungated.
      if (
        !isDepBucket(section) ||
        typeof name !== "string" ||
        typeof range !== "string"
      ) {
        throw new Error(
          `${manifest.file}: patches[${patchIndex}] (package-json-dependency) needs a ` +
            `string "name", a string "range", and a "section" naming a package.json ` +
            `dependency map`
        );
      }
      if (isSkippedName(name) || isSkippedSpec(range)) {
        continue;
      }
      deps.push({
        bucket: section,
        name,
        spec: range,
        kind: classifySpec(range),
        patchIndex,
        patchFile: typeof patch.file === "string" ? patch.file : undefined,
      });
    }
  };

  if (manifest.kind === "package-json") {
    pushObject("dependencies");
    pushObject("devDependencies");
  } else {
    pushArray("dependencies");
    pushArray("devDependencies");
    pushPatches();
  }
  return { deps, file: manifest.file, json, kind: manifest.kind, raw };
}

// --- The Expo SDK group --------------------------------------------------------
// The SDK list ships inside the `expo` package, so it is read from the registry tarball
// of the planned `expo` version. Tests inject `packument` and `sdkList`, so none of this
// reaches the network under `node --test`.

/** The package.json an `apps/mobile` patch writes into, and the manifest that pins its SDK. */
const MOBILE_PACKAGE_JSON = "apps/mobile/package.json";
const MOBILE_MANIFEST = join("modules", "mobile", "files", "package.json");

/** Something that answers a URL with its body bytes. Tests pass a fake. */
export type FetchBytes = (url: string) => Promise<Uint8Array>;

const fetchBytes: FetchBytes = async (url) => {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`registry ${res.status} for ${url}`);
  }
  return new Uint8Array(await res.arrayBuffer());
};

/**
 * One file of an uncompressed tar archive, as text, or null when the archive lacks it.
 * Reads the ustar `prefix` field too, since a long path is split across it.
 */
export function readTarEntry(tar: Uint8Array, path: string): string | null {
  const decoder = new TextDecoder();
  const field = (start: number, length: number): string => {
    const bytes = tar.subarray(start, start + length);
    const nul = bytes.indexOf(0);
    return decoder.decode(nul === -1 ? bytes : bytes.subarray(0, nul));
  };
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const name = field(offset, 100);
    if (name === "") {
      return null; // the zero block that ends the archive
    }
    const size = Number.parseInt(field(offset + 124, 12).trim() || "0", 8);
    const prefix = field(offset + 257, 6).startsWith("ustar")
      ? field(offset + 345, 155)
      : "";
    const body = offset + 512;
    if ((prefix ? `${prefix}/${name}` : name) === path) {
      return decoder.decode(tar.subarray(body, body + size));
    }
    offset = body + Math.ceil(size / 512) * 512;
  }
  return null;
}

/** Merge expo's own `dependencies` under its `bundledNativeModules.json`; the list wins. */
export function sdkListFrom(
  bundled: unknown,
  expoDependencies: unknown
): ExpoSdkList {
  const list: ExpoSdkList = {};
  for (const source of [expoDependencies, bundled]) {
    if (!isRecord(source)) {
      continue;
    }
    for (const [name, range] of Object.entries(source)) {
      if (typeof range === "string") {
        list[name] = range;
      }
    }
  }
  return list;
}

const sdkListCache = new Map<string, Promise<ExpoSdkList>>();

/** The SDK list of `expo@version`, read from the tarball its packument entry names. */
export function fetchExpoSdkList(
  version: string,
  expo: Packument,
  get: FetchBytes = fetchBytes
): Promise<ExpoSdkList> {
  const cached = sdkListCache.get(version);
  if (cached) {
    return cached;
  }
  const p = (async (): Promise<ExpoSdkList> => {
    const doc = expo.versions[version];
    const dist = isRecord(doc) ? doc.dist : undefined;
    const tarball = isRecord(dist) ? dist.tarball : undefined;
    if (!isRecord(doc) || typeof tarball !== "string") {
      throw new Error(`expo@${version} has no tarball in the registry`);
    }
    const tar = gunzipSync(await get(tarball));
    const bundled = readTarEntry(tar, "package/bundledNativeModules.json");
    if (bundled === null) {
      throw new Error(`expo@${version} ships no bundledNativeModules.json`);
    }
    return sdkListFrom(JSON.parse(bundled), doc.dependencies);
  })();
  // A failed read is not cached, so a test or a retry with another fetch starts clean.
  p.catch(() => sdkListCache.delete(version));
  sdkListCache.set(version, p);
  return p;
}

/** The SDK one manifest pins, with the list it resolved to. */
interface SdkContext extends ExpoSdkPlan {
  list: ExpoSdkList;
  /** Names `expo.install.exclude` takes out of the SDK check, as Expo itself does. */
  exclude: ReadonlySet<string>;
}

function installExclude(json: Record<string, unknown>): Set<string> {
  const expo = json.expo;
  const install = isRecord(expo) ? expo.install : undefined;
  const exclude = isRecord(install) ? install.exclude : undefined;
  return new Set(
    Array.isArray(exclude)
      ? exclude.filter((x): x is string => typeof x === "string")
      : []
  );
}

/** How `resolveRows` reaches the registry. Every field has a network default. */
export interface ResolveOptions {
  /** Cross to the newest SDK; never set under `--check`. */
  allowMajor: boolean;
  packument?: (name: string) => Promise<Packument>;
  sdkList?: (version: string, expo: Packument) => Promise<ExpoSdkList>;
  onResolved?: (name: string) => void;
}

/**
 * Resolve every dep of every manifest into a report row. A manifest that declares `expo`
 * puts each package its SDK lists into the Expo SDK group; every other dep, and `expo`
 * itself, takes the within-major policy.
 */
export async function resolveRows(
  manifests: Manifest[],
  options: ResolveOptions
): Promise<Row[]> {
  const getPackument = options.packument ?? fetchPackument;
  const getSdkList = options.sdkList ?? fetchExpoSdkList;

  const contexts = new Map<string, Promise<SdkContext>>();
  let mobile: Promise<SdkContext> | undefined;
  for (const manifest of manifests) {
    const expoDep = manifest.deps.find(
      (d) => d.name === "expo" && d.patchIndex === undefined
    );
    if (manifest.kind !== "package-json" || expoDep === undefined) {
      continue;
    }
    const context = (async (): Promise<SdkContext> => {
      const expo = await getPackument("expo");
      const plan = planExpoSdk(
        evaluateDependency(expoDep, expo),
        options.allowMajor
      );
      if (plan === null) {
        throw new Error("expo has no stable version to read an SDK list from");
      }
      return {
        ...plan,
        exclude: installExclude(manifest.json),
        list: await getSdkList(plan.version, expo),
      };
    })();
    // A manifest whose only dep is `expo` has no row awaiting this; mark it handled.
    context.catch(() => null);
    contexts.set(manifest.file, context);
    if (manifest.file.endsWith(`${sep}${MOBILE_MANIFEST}`)) {
      mobile = context;
    }
  }

  const sdkContextFor = (
    manifest: Manifest,
    dep: Dep
  ): Promise<SdkContext> | undefined => {
    if (dep.name === "expo") {
      return undefined;
    }
    if (dep.patchFile === MOBILE_PACKAGE_JSON) {
      return mobile;
    }
    return dep.patchIndex === undefined
      ? contexts.get(manifest.file)
      : undefined;
  };

  const jobs: Job[] = manifests.flatMap((manifest) =>
    manifest.deps.map((dep) => ({ dep, manifest }))
  );
  return mapWithConcurrency(jobs, 12, async ({ manifest, dep }) => {
    let row: Row;
    try {
      const sdkContext = sdkContextFor(manifest, dep);
      const context = sdkContext
        ? await sdkContext.catch((error: unknown) => {
            throw new Error(
              `Expo SDK list: ${error instanceof Error ? error.message : String(error)}`
            );
          })
        : undefined;
      const range =
        context && !context.exclude.has(dep.name)
          ? context.list[dep.name]
          : undefined;
      const packument = await getPackument(dep.name);
      let decision: Evaluation;
      if (context !== undefined && range !== undefined) {
        decision = evaluateSdkDependency(
          dep,
          range,
          packument,
          context.crossing
        );
        row = { dep, manifest, ...decision, sdk: context.version };
        if (decision.status === "unresolved") {
          row.error = `no published version fits the SDK range ${range}`;
        }
      } else {
        decision = evaluateDependency(dep, packument);
        row = { dep, manifest, ...decision };
      }
    } catch (error) {
      row = {
        manifest,
        dep,
        candidates: [],
        resolved: null,
        status: "unresolved",
        error: error instanceof Error ? error.message : String(error),
      };
    }
    options.onResolved?.(dep.name);
    return row;
  });
}

/** What `deps:check` counts: every row and action pin a default apply would change. */
export function pendingCount(
  rows: readonly Row[],
  actionRows: readonly ActionRow[]
): number {
  return (
    rows.filter((r) => ACTIONABLE.has(r.status)).length +
    actionRows.filter((r) => r.status === "update").length
  );
}

/** The writes `--yes`, a non-TTY run and `--dry-run` apply: primaries, majors on opt-in. */
export function defaultWrites(
  candidates: Candidate[],
  allowMajor: boolean
): Candidate[] {
  return candidates.filter((c) => c.kind === "primary" || allowMajor);
}

// --- Repo's own pins (for the shared-dep major-divergence note) --------------
async function readRepoPins(): Promise<Map<string, string>> {
  const pins = new Map<string, string>(); // name → exact/spec version
  for (const rel of ["package.json", "packages/cli/package.json"]) {
    try {
      const parsed: unknown = JSON.parse(
        await readFile(join(root, rel), "utf-8")
      );
      if (!isRecord(parsed)) {
        continue;
      }
      for (const bucket of DEP_BUCKETS) {
        const map = parsed[bucket];
        if (!isRecord(map)) {
          continue;
        }
        for (const [name, spec] of Object.entries(map)) {
          pins.set(name, String(spec));
        }
      }
    } catch {
      // ignore a missing manifest
    }
  }
  return pins;
}

// --- Cross-manifest divergence (informational) -------------------------------
// One dep name pinned at two different versions across the manifests scanned in this run.
// The updater resolves each manifest independently, so nothing here forces them together;
// the note exists so a maintainer sees the split instead of discovering it in a scaffold.
// Full versions are compared, not majors: `zod 4.4.3` next to `zod 4.5.0` is still a split.
function buildDivergenceNotes(rows: Row[]): string[] {
  const bySpec = new Map<string, Map<string, Set<string>>>(); // name → spec → files
  for (const { manifest, dep } of rows) {
    // a range or a bare spec has no single version to compare
    if (dep.kind !== "exact") {
      continue;
    }
    let specs = bySpec.get(dep.name);
    if (!specs) {
      specs = new Map<string, Set<string>>();
      bySpec.set(dep.name, specs);
    }
    // A Set, because one manifest can list the same dep in `dependencies` and
    // `devDependencies` at the same spec; the path must appear once.
    const files = specs.get(dep.spec);
    if (files) {
      files.add(relative(root, manifest.file));
    } else {
      specs.set(dep.spec, new Set([relative(root, manifest.file)]));
    }
  }

  const notes: string[] = [];
  for (const name of [...bySpec.keys()].toSorted()) {
    const specs = bySpec.get(name)!;
    if (specs.size < 2) {
      continue;
    }
    // `cmp` returns 0 for any two specs `parseSemver` rejects (two prerelease pins,
    // say), so fall back to a lexical tiebreak to keep the note's order stable.
    const parts = [...specs.keys()]
      .toSorted((a, b) => cmp(a, b) || a.localeCompare(b))
      .map(
        (spec) => `${spec} (${[...specs.get(spec)!].toSorted().join(", ")})`
      );
    notes.push(`${name}: diverges across manifests — ${parts.join(" vs ")}.`);
  }
  return notes;
}

// --- Report + write ----------------------------------------------------------
const STATUS_LABEL: Record<Status, string> = {
  "bare→pinned": "bare→pinned",
  "major-available": "major-available",
  "off-sdk": "off-sdk",
  outdated: "outdated",
  "range→exact": "range→exact",
  unresolved: "unresolved",
  "up-to-date": "up-to-date",
};

// --- Terminal presentation (clack + picocolors) ------------------------------
// stripAnsi / wrapForNote are duplicated from packages/cli/src/lib/tui.ts rather
// than imported: this is a standalone root script, and reaching across the package
// boundary into the CLI's TS source would drag in a build step. They're tiny.
// The control character is deliberate: this pattern exists to match ANSI escapes, which
// is exactly what `no-control-regex` flags. Suppressed here and at the original in
// packages/cli/src/lib/tui.ts, and nowhere else.
// oxlint-disable-next-line no-control-regex
const ANSI_PATTERN = /\u001B\[[0-9;]*m/g;
// The escape itself, as an escape sequence rather than a literal control byte — a raw
// 0x1b in the source makes grep treat this whole file as binary and skip it.
const ESC = "\u001B";
function stripAnsi(text: string): string {
  return text.replaceAll(ANSI_PATTERN, "");
}

// Hard-wrap to the terminal width so a clack `note` box can't overflow the rail.
// Widths are measured on the ANSI-stripped text so colored words wrap by their
// visible length; words carrying ANSI codes are left whole (a raw slice could cut
// mid-escape).
function wrapForNote(text: string): string {
  const width = Math.max(24, (process.stdout.columns ?? 80) - 6);
  const out: string[] = [];
  for (const line of text.split("\n")) {
    let current = "";
    for (const word of line.split(" ")) {
      let chunk = word;
      while (stripAnsi(chunk).length > width && !chunk.includes(ESC)) {
        if (current) {
          out.push(current);
          current = "";
        }
        out.push(chunk.slice(0, width));
        chunk = chunk.slice(width);
      }
      const candidate = current ? `${current} ${chunk}` : chunk;
      if (stripAnsi(candidate).length > width) {
        out.push(current);
        current = chunk;
      } else {
        current = candidate;
      }
    }
    out.push(current);
  }
  return out.join("\n");
}

// Semver bump level between two stable versions (null when either isn't a triple).
// Below 1.0 semver makes no stability promise, so a `0.y → 0.z` change reads as major.
export function semverDelta(cur: string, target: string): SemverLevel | null {
  const a = parseSemver(cur);
  const b = parseSemver(target);
  if (!a || !b) {
    return null;
  }
  if (b[0] !== a[0]) {
    return "major";
  }
  if (a[0] === 0 && b[1] !== a[1]) {
    return "major";
  }
  if (b[1] !== a[1]) {
    return "minor";
  }
  if (b[2] !== a[2]) {
    return "patch";
  }
  return "none";
}

const DELTA_COLOR = { major: pc.red, minor: pc.cyan, patch: pc.green };

// Color the target version by its bump level vs the current pin — npm-check-updates'
// scheme (red major / cyan minor / green patch) — dimming the unchanged leading
// segments so only the part that moved stands out. A non-exact current spec (range,
// bare) has no triple to diff, so the whole exact target reads cyan (a migration).
function colorTarget(cur: string, target: string): string {
  const delta = semverDelta(cur, target);
  if (!delta || delta === "none") {
    return pc.cyan(target);
  }
  // A bump level means both versions parsed, so this re-parse cannot fail — but fall
  // back to the migration color instead of asserting, so a later change to semverDelta
  // can never turn a report row into a crash.
  const b = parseSemver(target);
  if (!b) {
    return pc.cyan(target);
  }
  const first = delta === "major" ? 0 : delta === "minor" ? 1 : 2;
  const head = b.slice(0, first).join(".");
  const tail = b.slice(first).join(".");
  return (head ? pc.dim(`${head}.`) : "") + DELTA_COLOR[delta](tail);
}

// Which report group a row renders under. Actionable `outdated` rows split by bump
// level; migrations and errors get their own groups; up-to-date is hidden.
function groupKey(row: Row): GroupKey {
  if (row.sdk !== undefined && row.status !== "unresolved") {
    return row.status === "up-to-date" ? "up-to-date" : "expo-sdk";
  }
  switch (row.status) {
    case "outdated": {
      // decideStatus only returns "outdated" with a resolved target, so the null arm is
      // unreachable; it falls to "patch", which is where a null delta already went.
      const target = row.resolved?.target;
      const d = target ? semverDelta(row.dep.spec, target) : null;
      return d === "major" ? "major" : d === "minor" ? "minor" : "patch";
    }
    case "range→exact":
    case "bare→pinned": {
      return "migration";
    }
    case "major-available": {
      return "major-available";
    }
    case "unresolved": {
      return "unresolved";
    }
    default: {
      return "up-to-date";
    }
  }
}

// The trailing markers on a dep's name in the report: which bucket it lands in, and
// whether it is a `package-json-dependency` patch rather than a bucket entry. Without the
// patch marker a descriptor that both declares and patches the same package renders two
// rows that read identically.
function depTag(dep: Dep): string {
  const bucket =
    dep.bucket === "dependencies" ? "" : ` ${SHORT_BUCKET[dep.bucket]}`;
  const patch = dep.patchIndex === undefined ? "" : " patch";
  return bucket || patch ? pc.dim(`${bucket}${patch}`) : "";
}

const SHORT_BUCKET: Record<DepBucket, string> = {
  dependencies: "dep",
  devDependencies: "dev",
  peerDependencies: "peer",
  optionalDependencies: "opt",
};

function renderRow(row: Row): string {
  const dev = depTag(row.dep);
  const file = pc.dim(relative(root, row.manifest.file));
  const name = pc.cyan(row.dep.name);
  if (row.status === "unresolved") {
    // A row with no error resolved fine but has no stable release to pin.
    const reason = row.error
      ? `${pc.red("registry error")}${pc.dim(` — ${row.error}`)}`
      : pc.red("no stable release");
    return `${name}${dev}  ${reason}  ${file}`;
  }
  const cur = row.dep.spec === "" ? pc.dim("(bare)") : row.dep.spec;
  const colored = colorTarget(row.dep.spec, row.resolved?.target ?? "—");
  return `${name}${dev}  ${cur} ${pc.dim("→")} ${colored}  ${file}`;
}

// The dedicated "major available" row: current → highest existing major, in red. Shown
// for every dep with a newer major regardless of its within-major status, so a bump like
// `astro 5 → 7` always surfaces in its own section (and its own picker group).
function renderMajorRow(row: Row): string {
  const dev = depTag(row.dep);
  const file = pc.dim(relative(root, row.manifest.file));
  const name = pc.cyan(row.dep.name);
  const cur = row.dep.spec === "" ? pc.dim("(bare)") : row.dep.spec;
  return `${name}${dev}  ${cur} ${pc.dim("→")} ${pc.red(row.resolved?.targetOverall ?? "—")}  ${file}`;
}

// --- Update candidates -------------------------------------------------------
// One proposed write per (dep, kind). `primary` is the within-major exact pin — the safe
// default: pre-checked in the picker and applied by non-interactive runs. `major` is the
// cross-major bump to `targetOverall`, listed in its own group and UNchecked; a
// maintainer opts into it per-dep (picker) or wholesale (--allow-major). When both are
// chosen for one dep the write pass keeps the higher version, so major wins.
const PRIMARY_GROUP_TITLE = {
  migration: "Pin / migrate to exact",
  minor: "Minor",
  patch: "Patch",
};
export const MAJOR_GROUP_TITLE =
  "Major — crosses a major, review before selecting";
export const EXPO_SDK_GROUP_TITLE = "Expo SDK — the versions the SDK lists";
export const EXPO_SDK_CROSSING_TITLE =
  "Expo SDK — crosses to a new SDK, review before selecting";

function primaryGroupTitle(cur: string, target: string): string {
  const d = semverDelta(cur, target);
  if (d === "patch") {
    return PRIMARY_GROUP_TITLE.patch;
  }
  if (d === "minor") {
    return PRIMARY_GROUP_TITLE.minor;
  }
  return PRIMARY_GROUP_TITLE.migration; // range/bare migration — no diffable triple
}

// Lift the policy's candidates onto their rows and give each the report group the
// picker lists it under. A primary that `semverDelta` reads as major (a `0.y → 0.z`
// bump) joins the major group, so it is never pre-checked and needs --allow-major.
// An Expo SDK row keeps the policy's kind: the SDK list, not semver, decides whether its
// write crosses anything, and an `expo` major joins the SDK crossing group.
export function buildCandidates(rows: Row[]): Candidate[] {
  const out: Candidate[] = [];
  for (const row of rows) {
    const isExpo = row.dep.name === "expo";
    for (const c of row.candidates) {
      if (row.sdk !== undefined || (isExpo && c.kind === "major")) {
        out.push({
          group:
            c.kind === "major" ? EXPO_SDK_CROSSING_TITLE : EXPO_SDK_GROUP_TITLE,
          kind: c.kind,
          row,
          target: c.target,
        });
        continue;
      }
      const kind =
        c.kind === "major" || semverDelta(row.dep.spec, c.target) === "major"
          ? "major"
          : c.kind;
      out.push({
        group:
          kind === "major"
            ? MAJOR_GROUP_TITLE
            : primaryGroupTitle(row.dep.spec, c.target),
        kind,
        row,
        target: c.target,
      });
    }
  }
  return out;
}

// Picker label for a candidate: name [dev]  current → target (target colored by kind).
function candidateLabel(c: Candidate): string {
  const dev = depTag(c.row.dep);
  const cur = c.row.dep.spec === "" ? pc.dim("(bare)") : c.row.dep.spec;
  const tgt =
    c.kind === "major"
      ? pc.red(c.target)
      : colorTarget(c.row.dep.spec, c.target);
  return `${pc.cyan(c.row.dep.name)}${dev}  ${cur} ${pc.dim("→")} ${tgt}`;
}

// Post-selection summary line: solid, bold coloring with NO dimmed segments, so the "here's
// what you're about to apply" list stays clearly legible (unlike the diff-style dimming of
// the report/picker rows, which clack additionally dims when it echoes the submission).
function selectionLine(c: Candidate): string {
  const dev = depTag(c.row.dep);
  const cur = c.row.dep.spec === "" ? "(bare)" : c.row.dep.spec;
  const file = pc.dim(relative(root, c.row.manifest.file));
  const color =
    c.kind === "major"
      ? pc.red
      : semverDelta(c.row.dep.spec, c.target) === "patch"
        ? pc.green
        : pc.cyan;
  return `${pc.bold(pc.cyan(c.row.dep.name))}${dev}  ${cur} → ${pc.bold(color(c.target))}  ${file}`;
}

// The interactive group-picker + confirm. Returns the chosen candidates, or null when
// the maintainer cancelled, declined the confirm, or selected nothing (no files touched).
async function pickInteractive(
  candidates: Candidate[]
): Promise<Candidate[] | null> {
  const ORDER = [
    PRIMARY_GROUP_TITLE.patch,
    PRIMARY_GROUP_TITLE.minor,
    PRIMARY_GROUP_TITLE.migration,
    EXPO_SDK_GROUP_TITLE,
    MAJOR_GROUP_TITLE,
    EXPO_SDK_CROSSING_TITLE,
  ];
  // An option's value is its index into `candidates`, so a pick maps straight back.
  const groups: Record<string, Option<number>[]> = {};
  for (const [i, c] of candidates.entries()) {
    (groups[c.group] ??= []).push({
      hint: relative(root, c.row.manifest.file),
      label: candidateLabel(c),
      value: i,
    });
  }
  const options: Record<string, Option<number>[]> = {};
  for (const title of ORDER) {
    const group = groups[title];
    if (group) {
      options[title] = group;
    }
  }

  const picked = await groupMultiselect<number>({
    groupSpacing: 1,
    initialValues: candidates.flatMap((c, i) =>
      c.kind === "primary" ? [i] : []
    ),
    message: "Select updates to apply",
    options,
    required: false,
    selectableGroups: true,
  });
  if (isCancel(picked)) {
    cancel("Update cancelled — no files changed.");
    return null;
  }
  if (picked.length === 0) {
    outro(pc.dim("Nothing selected — no files changed."));
    return null;
  }
  // Every index came out of the option list built above, so nothing is dropped here.
  const chosen = picked.flatMap((i) => candidates[i] ?? []);
  note(
    wrapForNote(chosen.map(selectionLine).join("\n")),
    pc.cyan(
      pc.bold(
        `Selected ${chosen.length} update${chosen.length === 1 ? "" : "s"}`
      )
    )
  );
  const ok = await confirm({
    message: `Apply ${chosen.length} update${chosen.length === 1 ? "" : "s"}?`,
  });
  if (isCancel(ok) || !ok) {
    cancel("Update cancelled — no files changed.");
    return null;
  }
  return chosen;
}

async function main(): Promise<void> {
  const discovered = await discoverManifests();
  const repoPins = await readRepoPins();

  intro(pc.bgCyan(pc.black(flags.check ? " deps:check " : " deps:update ")));
  log.info(
    pc.dim(
      `exact pins · within-major${flags.allowMajor ? " · --allow-major" : ""}`
    )
  );

  // Flatten every scannable dep across manifests, then resolve them in parallel (bounded)
  // behind a progress spinner. Each read manifest carries its own parsed document, which
  // the write pass rewrites in place.
  const manifests: Manifest[] = [];
  const jobs: Job[] = [];
  for (const discoveredManifest of discovered) {
    const manifest = await readManifestDeps(discoveredManifest);
    manifests.push(manifest);
    for (const dep of manifest.deps) {
      jobs.push({ manifest, dep });
    }
  }

  const s = spinner();
  s.start(
    `Resolving ${jobs.length} dependenc${jobs.length === 1 ? "y" : "ies"} from npm`
  );
  let done = 0;
  // `deps:check` gates what a default apply writes, so it never plans an SDK crossing.
  const rows = await resolveRows(manifests, {
    allowMajor: flags.allowMajor && !flags.check,
    onResolved: (name) => {
      s.message(`Resolved ${++done}/${jobs.length} — ${name}`);
    },
  });
  s.stop(
    `Resolved ${jobs.length} dependenc${jobs.length === 1 ? "y" : "ies"} from npm`
  );

  // Informational: a shared dep whose major diverges from the repo's own pin. Built after
  // resolution so the note order stays stable regardless of parallel completion order.
  const notes: string[] = [];
  for (const { dep } of rows.filter((r) => r.resolved)) {
    const repoSpec = repoPins.get(dep.name);
    if (
      repoSpec &&
      specMajor(repoSpec) !== null &&
      specMajor(dep.spec) !== null &&
      specMajor(repoSpec) !== specMajor(dep.spec)
    ) {
      notes.push(
        `${dep.name}: template pins major ${specMajor(dep.spec)} vs repo's ${specMajor(repoSpec)} (${repoSpec}) — resolved independently.`
      );
    }
  }

  // Informational: the same dep name pinned at two versions across the scanned manifests.
  notes.push(...buildDivergenceNotes(rows));

  printReport(rows, notes);

  const actionRows = await resolveActionPins(flags.allowMajor);
  printActionReport(actionRows);
  const actionUpdates = actionRows.filter((r) => r.status === "update");

  if (flags.check) {
    // Read-only CI gate: exit non-zero only on what a default deps:update would change.
    const pending = pendingCount(rows, actionRows);
    outro(
      pending > 0
        ? pc.yellow(`${pending} pending — run ${pc.bold("pnpm deps:update")}`)
        : pc.green("up to date")
    );
    process.exit(pending > 0 ? 1 : 0);
  }

  // The action pins are their own group: written with no prompt under --yes, a non-TTY
  // or --dry-run (which writes nothing), and after one confirm in a TTY.
  if (actionUpdates.length > 0) {
    const write =
      flags.dryRun || flags.yes || !process.stdout.isTTY
        ? true
        : await confirm({
            message: `Update ${actionUpdates.length} GitHub Actions pin${actionUpdates.length === 1 ? "" : "s"}?`,
          });
    if (write === true) {
      await writeActionPins(actionUpdates);
    }
  }

  const candidates = buildCandidates(rows);
  if (candidates.length === 0) {
    outro(pc.green("Nothing to update — every scanned dependency is current."));
    return;
  }

  let toWrite: Candidate[];
  if (flags.dryRun) {
    // Preview only: never prompt. Show exactly what a default apply would change (every
    // primary bump, plus majors only with --allow-major); writeUpdates prints the
    // "would update" lines and writes nothing.
    toWrite = defaultWrites(candidates, flags.allowMajor);
  } else if (process.stdout.isTTY && !flags.yes) {
    // TTY: always pick + confirm. Primaries pre-checked; majors listed, unchecked.
    const picked = await pickInteractive(candidates);
    if (picked === null) {
      return;
    } // cancelled, declined, or nothing selected
    toWrite = picked;
  } else {
    // Non-interactive (--yes or piped): every primary bump, plus majors only when the
    // maintainer explicitly opted in with --allow-major.
    if (!process.stdout.isTTY && !flags.yes) {
      log.info(
        pc.dim(
          "Non-TTY — applying all eligible updates (pass -y in a TTY to skip the picker)."
        )
      );
    }
    toWrite = defaultWrites(candidates, flags.allowMajor);
  }

  await writeUpdates(manifests, toWrite);
}

function printReport(rows: Row[], notes: string[]): void {
  const buckets = new Map<GroupKey, Row[]>();
  for (const row of rows) {
    const key = groupKey(row);
    if (key === "up-to-date") {
      continue;
    }
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.push(row);
    } else {
      buckets.set(key, [row]);
    }
  }

  let shown = 0;
  const section = (
    groupRows: Row[] | undefined,
    color: Colorize,
    title: string,
    renderer: (row: Row) => string = renderRow
  ) => {
    if (!groupRows || groupRows.length === 0) {
      return;
    }
    shown += groupRows.length;
    note(
      wrapForNote(groupRows.map(renderer).join("\n")),
      color(`${title} ${pc.dim(`(${groupRows.length})`)}`)
    );
  };

  // Within-major actions first, split by bump level, then a dedicated section for every
  // dep with a newer major (shown regardless of its within-major status), then errors. Majors get their own box so a bump like `astro 5 → 7` never hides inside
  // a migration row.
  section(buckets.get("minor"), pc.cyan, "Minor");
  section(buckets.get("patch"), pc.green, "Patch");
  section(buckets.get("migration"), pc.cyan, "Pin / migrate to exact");
  const sdks = [...new Set(rows.flatMap((r) => r.sdk ?? []))].toSorted(cmp);
  section(
    buckets.get("expo-sdk"),
    pc.magenta,
    `Expo SDK — not the version expo@${sdks.join(", expo@")} lists`
  );
  section(
    rows.filter((r) => r.resolved?.newerMajor),
    pc.red,
    "Major available — crosses a major",
    renderMajorRow
  );
  section(buckets.get("unresolved"), pc.red, "Unresolved");

  if (notes.length) {
    note(
      wrapForNote(notes.map((n) => pc.dim(`• ${n}`)).join("\n")),
      pc.dim("Notes")
    );
  }

  if (rows.length === 0) {
    log.warn("No dependencies found to scan.");
    return;
  }
  const counts = new Map<Status, number>();
  for (const row of rows) {
    counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
  }
  const summary = [...counts]
    .map(([st, n]) => `${n} ${STATUS_LABEL[st]}`)
    .join(pc.dim(" · "));
  log.info(summary);
  if (shown === 0) {
    log.success("All scanned dependencies are up to date.");
  }
}

// Match the document's own indentation so an edited line doesn't stand out. Copied from
// `packages/cli/src/lib/patch/jsonc.ts:177` rather than imported: that module resolves
// under the CLI's build, this script runs under bare node type stripping, and importing
// across the boundary would drag the wrangler helpers along for eight lines.
function inferFormatting(source: string): FormattingOptions {
  const usesTabs = /^\t/m.test(source);
  const spaceIndent = source.match(/^( +)\S/m)?.[1];
  return {
    eol: source.includes("\r\n") ? "\r\n" : "\n",
    insertSpaces: !usesTabs,
    tabSize: spaceIndent ? spaceIndent.length : 2,
  };
}

/**
 * Where a dep's version lives in its manifest, as a jsonc-parser path. Three shapes:
 *
 * - `["patches", i, "range"]` — a descriptor's `package-json-dependency` patch.
 * - `[bucket, name]` — a package.json's object-form dependency map.
 * - `[bucket, idx]` — a descriptor's array-form `dependencies[]` / `devDependencies[]`.
 *
 * Returns `undefined` only for the array form when no entry matches `dep.name`, which is
 * the silent skip the write pass has always taken. Every other unexpected shape throws
 * with the manifest path, because the node was read out of this same document during the
 * scan: inventing it would write a pin into a manifest that never declared one.
 */
export function depPath(manifest: Manifest, dep: Dep): JSONPath | undefined {
  const { json } = manifest;

  if (dep.patchIndex !== undefined) {
    // The entry was read out of this same document and validated there, so it is present
    // and a record.
    const patches = json.patches;
    const patch = Array.isArray(patches) ? patches[dep.patchIndex] : undefined;
    if (!isRecord(patch)) {
      throw new Error(
        `${manifest.file}: patches[${dep.patchIndex}] is not an object`
      );
    }
    return ["patches", dep.patchIndex, "range"];
  }

  if (manifest.kind === "package-json") {
    const bucket = json[dep.bucket];
    if (!isRecord(bucket)) {
      throw new Error(`${manifest.file}: "${dep.bucket}" is not an object`);
    }
    return [dep.bucket, dep.name];
  }

  const arr = json[dep.bucket];
  if (!Array.isArray(arr)) {
    throw new TypeError(`${manifest.file}: "${dep.bucket}" is not an array`);
  }
  // Split at the LAST `@` so a scoped name like `@scope/pkg@1.0.0` keeps its leading one.
  const idx = arr.findIndex((e: unknown) => {
    const entry = String(e);
    const at = entry.lastIndexOf("@");
    return (at > 0 ? entry.slice(0, at) : entry) === dep.name;
  });
  return idx === -1 ? undefined : [dep.bucket, idx];
}

/**
 * What to write at `depPath`. A descriptor's array form carries the name in the string,
 * so the whole `name@version` entry is replaced; every other site holds a bare version.
 */
export function depValue(manifest: Manifest, dep: Dep, target: string): string {
  const isDescriptorArray =
    manifest.kind === "registry-item" && dep.patchIndex === undefined;
  return isDescriptorArray ? `${dep.name}@${target}` : target;
}

/** One chosen bump: the dep to rewrite and the exact version to write at its path. */
export interface Bump {
  dep: Dep;
  target: string;
}

/**
 * Fold a file's bumps over its own bytes and return the new source. One `modify` +
 * `applyEdits` per bump, re-parsing each time. jsonc-parser computes edit offsets against
 * the source it was handed, and promises nothing about applying two independent edit sets
 * to one string, so the sequential fold is the only correct order for a multi-bump file.
 * A dep whose path no longer resolves is skipped, leaving the source unchanged.
 */
export function applyBumps(manifest: Manifest, bumps: Bump[]): string {
  const formattingOptions = inferFormatting(manifest.raw);
  let source = manifest.raw;
  for (const { dep, target } of bumps) {
    const path = depPath(manifest, dep);
    if (path !== undefined) {
      const edits = modify(source, path, depValue(manifest, dep, target), {
        formattingOptions,
      });
      source = applyEdits(source, edits);
    }
  }
  return source;
}

// Rewrite each manifest's deps to the chosen exact version as a text edit over the file's
// own bytes, so key order, indentation, compact one-line arrays and the trailing newline
// all survive untouched (issue #93). `toWrite` is the list of chosen candidates
// ({ row, target, kind }); duplicates for one (file, bucket, name) collapse to the higher
// version, so a selected major overrides its within-major primary.
async function writeUpdates(
  manifests: Manifest[],
  toWrite: Candidate[]
): Promise<void> {
  const byKey = new Map<string, Candidate>();
  for (const c of toWrite) {
    const key = depKey(c.row.manifest.file, c.row.dep);
    const prev = byKey.get(key);
    if (!prev || cmp(c.target, prev.target) > 0) {
      byKey.set(key, c);
    }
  }

  const byFile = new Map<string, Candidate[]>();
  for (const c of byKey.values()) {
    const fileCands = byFile.get(c.row.manifest.file);
    if (fileCands) {
      fileCands.push(c);
    } else {
      byFile.set(c.row.manifest.file, [c]);
    }
  }

  let changed = 0;
  for (const manifest of manifests) {
    const fileCands = byFile.get(manifest.file);
    if (!fileCands || fileCands.length === 0) {
      continue;
    }
    const source = applyBumps(
      manifest,
      fileCands.map((c) => ({ dep: c.row.dep, target: c.target }))
    );

    for (const c of fileCands) {
      const { dep } = c.row;
      const { target } = c;
      changed++;
      log.step(
        `${pc.dim(relative(root, manifest.file))}  ${pc.cyan(dep.name)} ` +
          `${dep.spec || pc.dim("(bare)")} ${pc.dim("→")} ${
            c.kind === "major" ? pc.red(target) : colorTarget(dep.spec, target)
          }`
      );
    }

    if (!flags.dryRun && source !== manifest.raw) {
      await writeFile(manifest.file, source, "utf-8");
    }
  }

  const verb = flags.dryRun ? "would update" : "updated";
  outro(
    changed === 0
      ? pc.dim("Nothing to update.")
      : `${flags.dryRun ? pc.yellow("dry run — ") : ""}${verb} ${pc.bold(String(changed))} ${
          changed === 1 ? "dependency" : "dependencies"
        }.`
  );
}

// --- GitHub Actions pins (the `github-actions` group) -----------------------
// The workflows this repo ships to projects (`modules/*/files/**` and the base template)
// pin every `uses:` to a 40-character commit SHA, with the release tag in a `# vX.Y.Z`
// comment. A tag can be moved to other code; a SHA cannot. This group resolves each
// action's tags from the GitHub API, picks the newest `vX.Y.Z` within the pinned major
// (any major with --allow-major), and rewrites the SHA and the comment together. The
// repo's own `.github/` workflows stay on tags and are never scanned.

/** One `uses:` line of a shipped workflow. */
export interface ActionPin {
  file: string;
  /** Zero-based line index in the file. */
  line: number;
  /** `owner/repo`, the repository the tags come from. */
  repo: string;
  /** `owner/repo` plus any subdirectory, exactly as written before the `@`. */
  action: string;
  /** What follows the `@`: a SHA or a tag. */
  ref: string;
  /** The `# vX.Y.Z` comment, when the line carries one. */
  tag?: string;
}

/** One tag of an action's repository and the commit it names. */
export interface ActionTag {
  name: string;
  sha: string;
}

export interface ActionRow {
  pin: ActionPin;
  status: "up-to-date" | "update" | "unresolved";
  /** The tag and SHA the line should carry. */
  target?: ActionTag;
  /** A newer tag in a higher major, when the default stays within the pinned major. */
  newerMajor?: string;
  error?: string;
}

// The value may be quoted. The rewrite in `applyActionPins` writes it unquoted.
const USES_LINE =
  /^(\s*(?:-\s+)?uses:\s*)["']?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(\/[^@\s"']*)?@([^\s#"']+)["']?(?:\s*#\s*(\S+))?\s*$/;

const FULL_SHA = /^[0-9a-f]{40}$/;

/** Every `uses:` line of one workflow that names a repository action. */
export function parseActionPins(file: string, text: string): ActionPin[] {
  const pins: ActionPin[] = [];
  for (const [line, content] of text.split("\n").entries()) {
    const match = USES_LINE.exec(content);
    if (!match) {
      continue; // a local `./` action, a `docker://` image, or no `uses:` at all
    }
    const repo = match[2] ?? "";
    pins.push({
      file,
      line,
      repo,
      action: `${repo}${match[3] ?? ""}`,
      ref: match[4] ?? "",
      tag: match[5],
    });
  }
  return pins;
}

/** `v7.0.1` → `7.0.1`; anything that is not a full `vX.Y.Z` → null. */
function tagVersion(tag: string): string | null {
  const version = tag.replace(/^v/, "");
  return tag.startsWith("v") && parseSemver(version) !== null ? version : null;
}

/** The major the line pins today: from its `# vX.Y.Z` comment, or from a tag ref. */
function pinnedMajor(pin: ActionPin): number | null {
  const label = FULL_SHA.test(pin.ref) ? pin.tag : pin.ref;
  const match = label === undefined ? null : /^v(\d+)(?:\.|$)/.exec(label);
  return match ? Number(match[1]) : null;
}

/** Decide what one `uses:` line should carry, given its repository's tags. */
export function evaluateActionPin(
  pin: ActionPin,
  tags: readonly ActionTag[],
  allowMajor: boolean
): ActionRow {
  const releases = tags
    .filter((tag) => tagVersion(tag.name) !== null)
    .toSorted((a, b) =>
      cmp(tagVersion(a.name) ?? "", tagVersion(b.name) ?? "")
    );
  const newest = releases.at(-1);
  if (newest === undefined) {
    return {
      pin,
      status: "unresolved",
      error: `${pin.repo} has no vX.Y.Z tag`,
    };
  }
  const major = pinnedMajor(pin);
  const within =
    major === null || allowMajor
      ? newest
      : releases.findLast(
          (tag) => parseSemver(tagVersion(tag.name) ?? "")?.[0] === major
        );
  if (within === undefined) {
    return {
      pin,
      status: "unresolved",
      error: `${pin.repo} has no vX.Y.Z tag in major ${major}`,
    };
  }
  const current = pin.ref === within.sha && pin.tag === within.name;
  return {
    pin,
    status: current ? "up-to-date" : "update",
    target: within,
    newerMajor: within === newest ? undefined : newest.name,
  };
}

/** Rewrite each row's line to `<action>@<sha> # <tag>`, keeping the indent and the key. */
export function applyActionPins(
  text: string,
  rows: readonly ActionRow[]
): string {
  const lines = text.split("\n");
  for (const row of rows) {
    const content = lines[row.pin.line];
    const match = content === undefined ? null : USES_LINE.exec(content);
    if (row.target === undefined || !match) {
      continue;
    }
    lines[row.pin.line] =
      `${match[1]}${row.pin.action}@${row.target.sha} # ${row.target.name}`;
  }
  return lines.join("\n");
}

/** The workflows this repo ships: YAML under `modules/*\/files/` and the base template. */
export async function discoverWorkflows(): Promise<string[]> {
  const isYaml = (f: string) => f.endsWith(".yml") || f.endsWith(".yaml");
  const fromModules = await walk(
    join(root, "modules"),
    (f) => isYaml(f) && f.includes(join("", "files", "")),
    []
  );
  const fromBase = await walk(
    join(root, "packages/cli/templates/base"),
    isYaml,
    []
  );
  return [...fromModules, ...fromBase].toSorted();
}

/** Something that answers a GitHub API path with parsed JSON. Tests pass a fake. */
export type GithubGet = (path: string) => Promise<unknown>;

const githubGet: GithubGet = async (path) => {
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  const res = await fetch(`https://api.github.com${path}`, {
    headers: {
      accept: "application/vnd.github+json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status} for ${path}`);
  }
  const body: unknown = await res.json();
  return body;
};

/** Every tag of `repo` and the commit it names, from the tags API. */
export async function fetchActionTags(
  repo: string,
  get: GithubGet = githubGet
): Promise<ActionTag[]> {
  const tags: ActionTag[] = [];
  for (let page = 1; page <= 10; page++) {
    const body = await get(`/repos/${repo}/tags?per_page=100&page=${page}`);
    if (!Array.isArray(body)) {
      throw new TypeError(`GitHub API returned no tag list for ${repo}`);
    }
    for (const item of body as unknown[]) {
      const commit = isRecord(item) ? item.commit : undefined;
      if (
        isRecord(item) &&
        typeof item.name === "string" &&
        isRecord(commit) &&
        typeof commit.sha === "string"
      ) {
        tags.push({ name: item.name, sha: commit.sha });
      }
    }
    if (body.length < 100) {
      break;
    }
  }
  return tags;
}

/** Read every shipped workflow, resolve each action's tags once, and evaluate each line. */
export async function resolveActionPins(
  allowMajor: boolean,
  get: GithubGet = githubGet,
  files?: string[]
): Promise<ActionRow[]> {
  const pins: ActionPin[] = [];
  for (const file of files ?? (await discoverWorkflows())) {
    pins.push(...parseActionPins(file, await readFile(file, "utf-8")));
  }
  const byRepo = new Map<string, Promise<ActionTag[]>>();
  return Promise.all(
    pins.map(async (pin) => {
      let tags = byRepo.get(pin.repo);
      if (!tags) {
        tags = fetchActionTags(pin.repo, get);
        byRepo.set(pin.repo, tags);
      }
      try {
        return evaluateActionPin(pin, await tags, allowMajor);
      } catch (error) {
        return {
          pin,
          status: "unresolved" as const,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    })
  );
}

function renderActionRow(row: ActionRow): string {
  const where = pc.dim(`${relative(root, row.pin.file)}:${row.pin.line + 1}`);
  const from = FULL_SHA.test(row.pin.ref)
    ? `${row.pin.ref.slice(0, 7)} ${row.pin.tag ?? pc.dim("(no tag comment)")}`
    : `${row.pin.ref} ${pc.dim("(tag, not a SHA)")}`;
  if (row.status === "unresolved") {
    return `${pc.cyan(row.pin.action)} ${from} ${pc.red(row.error ?? "unresolved")}  ${where}`;
  }
  const to = row.target
    ? `${row.target.sha.slice(0, 7)} ${row.target.name}`
    : "";
  const major = row.newerMajor
    ? pc.red(` (major ${row.newerMajor} available)`)
    : "";
  const arrow =
    row.status === "update" ? ` ${pc.dim("→")} ${pc.green(to)}` : "";
  return `${pc.cyan(row.pin.action)} ${from}${arrow}${major}  ${where}`;
}

/** The `github-actions` box: every shipped `uses:` line and what it resolves to. */
function printActionReport(rows: readonly ActionRow[]): void {
  if (rows.length === 0) {
    log.warn("No shipped workflow names an action.");
    return;
  }
  note(
    wrapForNote(rows.map(renderActionRow).join("\n")),
    pc.magenta(`github-actions ${pc.dim(`(${rows.length})`)}`)
  );
}

/** Rewrite every `update` row's line, one file at a time. */
async function writeActionPins(rows: readonly ActionRow[]): Promise<void> {
  const byFile = new Map<string, ActionRow[]>();
  for (const row of rows.filter((r) => r.status === "update")) {
    byFile.set(row.pin.file, [...(byFile.get(row.pin.file) ?? []), row]);
  }
  for (const [file, fileRows] of byFile) {
    const before = await readFile(file, "utf-8");
    for (const row of fileRows) {
      log.step(`${pc.dim(relative(root, file))}  ${renderActionRow(row)}`);
    }
    if (!flags.dryRun) {
      await writeFile(file, applyActionPins(before, fileRows), "utf-8");
    }
  }
}

// Run the CLI only when node was pointed at this file. `scripts/update-deps.test.ts`
// imports the helpers above, and without this guard that import would start a full
// registry scan inside the test process. `process.argv[1]` is the entry script node
// resolved, so under `node --test` it is the test file and this stays false.
if (
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === import.meta.filename
) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(2);
  });
}
