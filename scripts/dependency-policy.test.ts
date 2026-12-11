// Fixed-input tests for the version-selection policy (ADR 0016). No network: every case
// hands `evaluateDependency` a dep and a packument, then asserts the whole decision — the
// resolved versions, the status, and the candidates.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ACTIONABLE,
  classifySpec,
  cmp,
  evaluateDependency,
  evaluateSdkDependency,
  isUnorderableExact,
  planExpoSdk,
  resolveSdkRange,
} from "./dependency-policy.ts";
import type { Packument, VersionSpec } from "./dependency-policy.ts";

/** A packument that lists the given versions. */
function packument(versions: string[]): Packument {
  return { versions: Object.fromEntries(versions.map((v) => [v, {}])) };
}

function dep(spec: string): VersionSpec {
  return { kind: classifySpec(spec), spec };
}

describe("version selection", () => {
  it("drops prereleases and ignores insertion order", () => {
    const e = evaluateDependency(
      dep("1.0.0"),
      packument(["1.2.0", "2.0.0-beta.1", "1.10.0", "1.9.0"])
    );
    assert.equal(e.resolved.target, "1.10.0");
    assert.equal(e.resolved.targetOverall, "1.10.0");
    assert.equal(e.resolved.newerMajor, false);
  });

  it("caps the primary target at the current major", () => {
    const e = evaluateDependency(
      dep("1.0.0"),
      packument(["1.0.0", "1.5.0", "2.0.0", "2.1.0"])
    );
    assert.equal(e.resolved.target, "1.5.0");
    assert.equal(e.resolved.targetOverall, "2.1.0");
    assert.equal(e.resolved.newerMajor, true);
    assert.equal(e.status, "outdated");
    assert.deepEqual(e.candidates, [
      { kind: "primary", target: "1.5.0" },
      { kind: "major", target: "2.1.0" },
    ]);
  });

  it("reports major-available with only a major candidate when the current major is current", () => {
    const e = evaluateDependency(dep("1.5.0"), packument(["1.5.0", "2.0.0"]));
    assert.equal(e.status, "major-available");
    assert.deepEqual(e.candidates, [{ kind: "major", target: "2.0.0" }]);
  });

  it("reports up-to-date with no candidates when nothing newer exists", () => {
    const e = evaluateDependency(dep("1.5.0"), packument(["1.0.0", "1.5.0"]));
    assert.equal(e.status, "up-to-date");
    assert.deepEqual(e.candidates, []);
  });

  it("pins the newest stable version with no release-age hold", () => {
    const e = evaluateDependency(
      dep("1.0.0"),
      packument(["1.0.0", "1.1.0", "1.2.0"])
    );
    assert.equal(e.resolved.target, "1.2.0");
    assert.equal(e.status, "outdated");
    assert.deepEqual(e.candidates, [{ kind: "primary", target: "1.2.0" }]);
  });

  it("reports unresolved when the registry has no stable versions at all", () => {
    const e = evaluateDependency(dep("1.0.0"), packument(["2.0.0-rc.1"]));
    assert.deepEqual(e.resolved, {
      newerMajor: false,
      target: null,
      targetOverall: null,
    });
    assert.equal(e.status, "unresolved");
    assert.deepEqual(e.candidates, []);
  });
});

describe("spec kinds", () => {
  it("migrates a range to the highest stable version within its major", () => {
    const e = evaluateDependency(
      dep("^1.2.0"),
      packument(["1.2.0", "1.4.0", "2.0.0"])
    );
    assert.equal(e.status, "range→exact");
    assert.deepEqual(e.candidates, [
      { kind: "primary", target: "1.4.0" },
      { kind: "major", target: "2.0.0" },
    ]);
  });

  it("pins a bare spec to the highest stable version across every major", () => {
    const e = evaluateDependency(
      dep(""),
      packument(["1.4.0", "2.0.0", "2.1.0"])
    );
    assert.equal(e.status, "bare→pinned");
    assert.equal(e.resolved.newerMajor, false);
    assert.deepEqual(e.candidates, [{ kind: "primary", target: "2.1.0" }]);
  });

  it("treats `latest` and `*` as bare", () => {
    assert.equal(classifySpec("latest"), "bare");
    assert.equal(classifySpec("*"), "bare");
    assert.equal(classifySpec("~1.2"), "range");
    assert.equal(classifySpec("1.2.3"), "exact");
    assert.equal(classifySpec("1.2.3-rc.1"), "exact");
  });

  it("reports an unorderable exact pin as unresolved and writes nothing, not even a major", () => {
    const spec = dep("1.3.0-rc.1");
    assert.equal(isUnorderableExact(spec), true);
    const e = evaluateDependency(spec, packument(["1.2.0", "1.3.0", "2.0.0"]));
    assert.equal(e.status, "unresolved");
    assert.equal(ACTIONABLE.has(e.status), false);
    assert.deepEqual(e.candidates, []);
  });
});

describe("cmp", () => {
  it("orders stable triples numerically, not lexically", () => {
    assert.ok(cmp("1.10.0", "1.9.0") > 0);
    assert.ok(cmp("2.0.0", "1.99.99") > 0);
    assert.equal(cmp("1.2.3", "1.2.3"), 0);
  });

  it("sorts an unparseable version below every stable one", () => {
    assert.ok(cmp("1.0.0", "9.9.9-rc.1") > 0);
    assert.equal(cmp("1.0.0-a", "9.0.0-b"), 0);
  });
});

describe("actionable statuses", () => {
  it("are exactly the four a default deps:update writes", () => {
    assert.deepEqual([...ACTIONABLE].toSorted(), [
      "bare→pinned",
      "off-sdk",
      "outdated",
      "range→exact",
    ]);
  });
});

describe("Expo SDK: resolveSdkRange", () => {
  const published = packument([
    "58.0.15",
    "58.0.16",
    "58.0.19",
    "58.1.0",
    "59.0.0",
    "58.0.20-canary.1",
  ]);

  it("takes an exact entry as written, prerelease included", () => {
    assert.equal(resolveSdkRange("0.88.2", packument([])), "0.88.2");
    assert.equal(resolveSdkRange("5.0.0-rc.2", packument([])), "5.0.0-rc.2");
  });

  it("pins a tilde range to its highest stable patch", () => {
    assert.equal(resolveSdkRange("~58.0.16", published), "58.0.19");
  });

  it("pins a caret range to its highest stable minor", () => {
    assert.equal(resolveSdkRange("^58.0.16", published), "58.1.0");
  });

  it("locks the minor of a caret range below 1.0", () => {
    const zero = packument(["0.5.0", "0.5.3", "0.6.0"]);
    assert.equal(resolveSdkRange("^0.5.0", zero), "0.5.3");
  });

  it("reads an || union", () => {
    assert.equal(resolveSdkRange("~57.0.0 || ~58.0.16", published), "58.0.19");
  });

  it("returns null for a shape it does not parse, or when nothing fits", () => {
    assert.equal(resolveSdkRange(">=58.0.0", published), null);
    assert.equal(resolveSdkRange("~60.0.0", published), null);
  });
});

describe("Expo SDK: evaluateSdkDependency", () => {
  const rn = packument(["0.87.0", "0.88.2", "0.89.0"]);

  it("reports a pin below the list as off-sdk with a primary write to the listed version", () => {
    const e = evaluateSdkDependency(dep("0.87.0"), "0.88.2", rn, false);
    assert.equal(e.status, "off-sdk");
    assert.deepEqual(e.candidates, [{ kind: "primary", target: "0.88.2" }]);
  });

  it("reports a pin above the list as off-sdk too, and writes the listed version", () => {
    const e = evaluateSdkDependency(dep("0.89.0"), "0.88.2", rn, false);
    assert.equal(e.status, "off-sdk");
    assert.deepEqual(e.candidates, [{ kind: "primary", target: "0.88.2" }]);
  });

  it("is up to date with no candidates on the listed version", () => {
    const e = evaluateSdkDependency(dep("0.88.2"), "0.88.2", rn, false);
    assert.equal(e.status, "up-to-date");
    assert.deepEqual(e.candidates, []);
  });

  it("offers a crossing write as a major, never a primary", () => {
    const e = evaluateSdkDependency(dep("0.88.2"), "0.89.0", rn, true);
    assert.equal(e.status, "major-available");
    assert.equal(ACTIONABLE.has(e.status), false);
    assert.deepEqual(e.candidates, [{ kind: "major", target: "0.89.0" }]);
  });

  it("is unresolved when nothing published fits the SDK range", () => {
    const e = evaluateSdkDependency(dep("0.88.2"), "~0.90.0", rn, false);
    assert.equal(e.status, "unresolved");
    assert.deepEqual(e.candidates, []);
  });
});

describe("Expo SDK: planExpoSdk", () => {
  const expo = packument(["58.1.2", "58.1.4", "59.0.0"]);

  it("follows the within-major target by default", () => {
    const plan = planExpoSdk(evaluateDependency(dep("58.1.2"), expo), false);
    assert.deepEqual(plan, { crossing: false, version: "58.1.4" });
  });

  it("crosses to the newest SDK only on opt-in", () => {
    const plan = planExpoSdk(evaluateDependency(dep("58.1.2"), expo), true);
    assert.deepEqual(plan, { crossing: true, version: "59.0.0" });
  });

  it("stays on the pinned SDK when it is current and no newer SDK exists", () => {
    const current = packument(["58.1.2"]);
    const plan = planExpoSdk(evaluateDependency(dep("58.1.2"), current), true);
    assert.deepEqual(plan, { crossing: false, version: "58.1.2" });
  });
});
