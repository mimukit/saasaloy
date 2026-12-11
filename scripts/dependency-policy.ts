// The version-selection policy behind `pnpm deps:update` / `deps:check` (ADR 0016),
// separated from the command so the rules can be tested with fixed inputs. Everything
// here is pure: no network, no flags. `update-deps.ts` fetches the packument and renders
// whatever this module decides.
//
// Policy, per package: enumerate the npm `versions` map, DROP prereleases, IGNORE
// dist-tags (never trust `latest`), and cap at the highest version WITHIN the current
// major. There is no release-age cooldown: a maintainer runs this by hand and picks every
// bump (ADR 0016, amended 2026-10-01). A newer major is surfaced as `major-available` and
// offered as its own candidate; the command decides whether that candidate is applied
// (--allow-major / the picker).

// --- Input types -------------------------------------------------------------

/** The slice of an npm packument the resolver uses, normalized at the fetch boundary. */
export interface Packument {
  /** The published `versions` map; only its keys are read. */
  versions: Record<string, unknown>;
}

/** How a version spec is written, which drives its status and what a write produces. */
export type SpecKind = "bare" | "exact" | "range";

/** The part of a dependency the policy reads: the spec as written and its kind. */
export interface VersionSpec {
  spec: string;
  kind: SpecKind;
}

// --- Result types ------------------------------------------------------------

/** What deps:update could pin for one dep, plus the context the report needs. */
export interface Resolved {
  /** Highest stable version within the current major: the safe default. */
  target: string | null;
  /** Highest stable version across ALL majors: what a major bump writes. */
  targetOverall: string | null;
  newerMajor: boolean;
}

export type Status =
  | "up-to-date"
  | "outdated"
  | "range→exact"
  | "bare→pinned"
  | "major-available"
  | "off-sdk"
  | "unresolved";

/** The statuses a default `deps:update` writes and `deps:check` exits 1 on. */
export const ACTIONABLE: ReadonlySet<Status> = new Set<Status>([
  "outdated",
  "range→exact",
  "bare→pinned",
  "off-sdk",
]);

export type CandidateKind = "primary" | "major";

/** One version the policy is willing to write. */
export interface PolicyCandidate {
  kind: CandidateKind;
  target: string;
}

/** The complete decision for one (dep, packument) pair. */
export interface Evaluation {
  resolved: Resolved;
  status: Status;
  /**
   * At most one `primary` and one `major` candidate. `primary` is present only when the
   * status is actionable and the target differs from the current spec; `major` only when a
   * stable version exists in a newer major.
   */
  candidates: PolicyCandidate[];
}

// --- Version-spec classification ---------------------------------------------
// A spec's "kind" drives its status and what deps:update writes:
//   exact  — "5.14.1"        → already pinned; bump only if a newer stable exists
//   range  — "^5", "~4.1"    → migrate to exact (range→exact)
//   bare   — "" (no version) → pin it (bare→pinned); only descriptor arrays can be bare
const EXACT_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function classifySpec(spec: string): SpecKind {
  if (spec === "" || spec === "latest" || spec === "*") {
    return "bare";
  }
  if (EXACT_RE.test(spec)) {
    return "exact";
  }
  return "range";
}

/** Leading major number of a spec, or null when there's nothing to anchor to (bare). */
export function specMajor(spec: string): number | null {
  const m = spec.match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

// --- Semver (stable-only) compare --------------------------------------------
// We only ever compare stable versions (prereleases are dropped before this), so a
// plain numeric triple compare is sufficient — no prerelease-precedence rules needed.
// The parse returns null for anything that is not a bare triple and every caller
// handles that null: the resolver only compares versions it already parsed, but a
// manifest's CURRENT spec can be a prerelease pin (EXACT_RE admits `1.2.3-beta`), and
// letting an unparsed capture flow into a comparison is how a bump decision goes
// silently wrong.

/** A stable version as a numeric triple. */
export type Semver = [number, number, number];

export function parseSemver(v: string): Semver | null {
  const m = v.match(/^(\d+)\.(\d+)\.(\d+)$/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// A version that is not a stable triple sorts BELOW every version that is, so a real
// release always reads as newer than an unparseable pin rather than comparing as equal.
export function cmp(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (pa === null || pb === null) {
    return (pa === null ? 0 : 1) - (pb === null ? 0 : 1);
  }
  return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
}

// An exact spec that EXACT_RE admits but parseSemver rejects: a prerelease or
// build-metadata pin such as `1.3.0-rc.1`. It has no orderable stable triple, so NO
// comparison against it can decide a bump — `cmp` sorts it BELOW every real release, so a
// LOWER stable version would read as "outdated" and a default apply would write a
// downgrade. Such a pin is reported and never written, which is the outcome the pre-#54
// script reached by throwing on the unparsed capture.
export function isUnorderableExact(dep: VersionSpec): boolean {
  return dep.kind === "exact" && parseSemver(dep.spec) === null;
}

// --- Resolution --------------------------------------------------------------

/**
 * Pick the versions the policy could write for one packument. `target` is the
 * within-major pin (the safe default, independent of any flag); `targetOverall` is the
 * highest stable version across ALL majors — what a deliberate major bump would write.
 */
export function resolveVersions(
  curMajor: number | null,
  doc: Packument
): Resolved {
  const stable = Object.keys(doc.versions).filter(
    (v) => parseSemver(v) !== null
  );
  stable.sort(cmp);

  // The within-major cap is a property of the dep, not a flag: majors are opted into
  // per-dep in the picker (or with --allow-major for non-interactive runs), never by
  // silently lifting the cap here. Bare specs have no anchor, so nothing to cap against.
  const withinMajor = (v: string): boolean => {
    if (curMajor === null) {
      return true;
    }
    const parsed = parseSemver(v);
    return parsed !== null && parsed[0] === curMajor;
  };

  // Every `[length - 1]` below is guarded by the `.length` check in front of it.
  const capped = stable.filter(withinMajor);
  const target = capped.length ? capped.at(-1)! : null;
  const targetOverall = stable.length ? stable.at(-1)! : null;
  const targetOverallSemver =
    targetOverall === null ? null : parseSemver(targetOverall);
  const newerMajor =
    curMajor !== null &&
    targetOverallSemver !== null &&
    targetOverallSemver[0] > curMajor;

  return { newerMajor, target, targetOverall };
}

// --- Status decision ---------------------------------------------------------

export function decideStatus(dep: VersionSpec, r: Resolved): Status {
  // No stable release in reach: the registry lists only prereleases, or none in the
  // current major. Nothing can be pinned, so it reports as unresolved.
  if (r.target === null) {
    return "unresolved";
  }
  if (dep.kind === "bare") {
    return "bare→pinned";
  }
  if (dep.kind === "range") {
    return "range→exact";
  }
  // exact — but only an orderable stable triple can be compared against the target, so an
  // unorderable pin is reported as unresolved (non-actionable: no exit-1, no write) rather
  // than being mis-read as outdated.
  if (isUnorderableExact(dep)) {
    return "unresolved";
  }
  if (cmp(r.target, dep.spec) > 0) {
    return "outdated";
  }
  // target === current within major; a newer major is the deliberate --allow-major path.
  if (r.newerMajor) {
    return "major-available";
  }
  return "up-to-date";
}

// --- Candidates --------------------------------------------------------------

export function buildCandidates(
  dep: VersionSpec,
  r: Resolved,
  status: Status
): PolicyCandidate[] {
  // Nothing is ever written over an unorderable exact pin — not even the opt-in major
  // arm below, which would otherwise cross a major on a spec we cannot compare.
  if (isUnorderableExact(dep)) {
    return [];
  }
  const out: PolicyCandidate[] = [];
  const cur = dep.spec;
  if (ACTIONABLE.has(status) && r.target && r.target !== cur) {
    out.push({ kind: "primary", target: r.target });
  }
  if (r.newerMajor && r.targetOverall) {
    const mo = parseSemver(r.targetOverall);
    const cm = specMajor(cur);
    if (mo && cm !== null && mo[0] > cm && r.targetOverall !== cur) {
      out.push({ kind: "major", target: r.targetOverall });
    }
  }
  return out;
}

// --- The one entry point -----------------------------------------------------

/**
 * The complete policy decision for one dependency: which versions resolve, what status
 * the report shows, and which writes are on offer. Pure — the caller supplies the
 * packument.
 */
export function evaluateDependency(
  dep: VersionSpec,
  packument: Packument
): Evaluation {
  const resolved = resolveVersions(specMajor(dep.spec), packument);
  const status = decideStatus(dep, resolved);
  return {
    candidates: buildCandidates(dep, resolved, status),
    resolved,
    status,
  };
}

// --- The Expo SDK group ------------------------------------------------------
// An Expo SDK release lists the version of each native package it was built against in
// `bundledNativeModules.json`. A package that SDK lists takes its version from that list,
// not from the within-major rule above: `react-native` 0.88 to 0.89 is a "major" by
// semver, yet the SDK, not the maintainer, decides it. `expo` itself keeps the normal
// policy, so crossing to a new SDK is the same opt-in as any other major.

/** Package name to the version range the pinned Expo SDK lists for it. */
export type ExpoSdkList = Record<string, string>;

/** The SDK whose list a run writes, and whether reaching it crosses an `expo` major. */
export interface ExpoSdkPlan {
  version: string;
  crossing: boolean;
}

/**
 * The `expo` version whose list governs this run: the one a default apply pins (the
 * within-major target), or the newest major when the caller opted into crossing.
 */
export function planExpoSdk(
  expo: Evaluation,
  allowMajor: boolean
): ExpoSdkPlan | null {
  const major = expo.candidates.find((c) => c.kind === "major");
  if (allowMajor && major) {
    return { crossing: true, version: major.target };
  }
  const target = expo.resolved.target;
  return target === null ? null : { crossing: false, version: target };
}

/** One `>=lo <hi` window over stable triples. */
interface Window {
  lo: Semver;
  hi: Semver;
}

function cmpTriple(a: Semver, b: Semver): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** The window one `~x.y.z`, `^x.y.z` or `x.y.z` comparator allows; null for any other shape. */
function rangeWindow(part: string): Window | null {
  const m = /^([~^]?)(\d+)\.(\d+)\.(\d+)$/.exec(part.trim());
  if (!m) {
    return null;
  }
  const lo: Semver = [Number(m[2]), Number(m[3]), Number(m[4])];
  const [x, y, z] = lo;
  if (m[1] === "~") {
    return { hi: [x, y + 1, 0], lo };
  }
  if (m[1] === "^") {
    // A caret below 1.0 locks the leftmost non-zero part, as npm's semver does.
    const hi: Semver =
      x > 0 ? [x + 1, 0, 0] : y > 0 ? [0, y + 1, 0] : [0, 0, z + 1];
    return { hi, lo };
  }
  return { hi: [x, y, z + 1], lo };
}

/**
 * The exact version an SDK range pins. An exact entry is taken as written, prerelease
 * included. A `~`, `^` or `||` range pins the highest stable published version inside it.
 * Null when the range has a shape this reader does not parse or nothing published fits.
 */
export function resolveSdkRange(range: string, doc: Packument): string | null {
  if (classifySpec(range) === "exact") {
    return range;
  }
  const windows: Window[] = [];
  for (const part of range.split("||")) {
    const w = rangeWindow(part);
    if (w === null) {
      return null;
    }
    windows.push(w);
  }
  const fits = (v: string): boolean => {
    const t = parseSemver(v);
    return (
      t !== null &&
      windows.some((w) => cmpTriple(t, w.lo) >= 0 && cmpTriple(t, w.hi) < 0)
    );
  };
  const matching = Object.keys(doc.versions).filter(fits).toSorted(cmp);
  return matching.at(-1) ?? null;
}

/**
 * The decision for a package the Expo SDK lists. The SDK's version is the only one in
 * policy, in either direction, so a pin above the list is drift as much as one below it.
 * Under a crossing plan the write is a `major` candidate: offered, never applied by default.
 */
export function evaluateSdkDependency(
  dep: VersionSpec,
  sdkRange: string,
  packument: Packument,
  crossing: boolean
): Evaluation {
  const target = resolveSdkRange(sdkRange, packument);
  const resolved: Resolved = {
    newerMajor: false,
    target,
    targetOverall: target,
  };
  if (target === null) {
    return { candidates: [], resolved, status: "unresolved" };
  }
  if (dep.spec === target) {
    return { candidates: [], resolved, status: "up-to-date" };
  }
  return crossing
    ? {
        candidates: [{ kind: "major", target }],
        resolved,
        status: "major-available",
      }
    : {
        candidates: [{ kind: "primary", target }],
        resolved,
        status: "off-sdk",
      };
}
