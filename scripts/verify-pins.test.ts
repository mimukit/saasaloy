// Tests for `scripts/verify-pins.ts` (issue #59). The defect this guards against is two
// copies of React in one scaffolded project: `packages/email-react` renders email with
// the same React the design system compiles against, and nothing in pnpm's resolution
// notices when those two exact pins drift apart.
//
// The rule table itself is exercised against the real files at the bottom, because a
// rule naming a manifest that has moved is the other way this check goes quietly dead.
//
// It runs on `node:test` under Node's type stripping, like the other maintainer-script
// suites. Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkRule,
  isExactVersion,
  PIN_RULES,
  readPin,
} from "./verify-pins.ts";
import type { PinnedManifest } from "./verify-pins.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function manifest(file: string, json: Record<string, unknown>): PinnedManifest {
  return { file, json };
}

describe("readPin", () => {
  it("finds a dependency", () => {
    assert.equal(
      readPin({ dependencies: { react: "19.2.8" } }, "react"),
      "19.2.8"
    );
  });

  it("finds a devDependency", () => {
    assert.equal(
      readPin({ devDependencies: { react: "19.2.8" } }, "react"),
      "19.2.8"
    );
  });

  it("finds a peerDependency", () => {
    assert.equal(
      readPin({ peerDependencies: { react: "19.2.8" } }, "react"),
      "19.2.8"
    );
  });

  it("prefers dependencies over devDependencies", () => {
    assert.equal(
      readPin(
        {
          dependencies: { react: "19.2.8" },
          devDependencies: { react: "19.1.0" },
        },
        "react"
      ),
      "19.2.8"
    );
  });

  it("returns undefined when the dep is absent", () => {
    assert.equal(
      readPin({ dependencies: { hono: "4.0.0" } }, "react"),
      undefined
    );
  });
});

describe("checkRule", () => {
  const rule = {
    dep: "react",
    files: ["a/package.json", "b/package.json"],
  } as const;

  it("passes when every manifest pins the same version", () => {
    const failure = checkRule(rule, [
      manifest("a/package.json", { dependencies: { react: "19.2.8" } }),
      manifest("b/package.json", { peerDependencies: { react: "19.2.8" } }),
    ]);
    assert.equal(failure, null);
  });

  it("fails on a skew and names both files and both versions", () => {
    const failure = checkRule(rule, [
      manifest("a/package.json", { dependencies: { react: "19.2.8" } }),
      manifest("b/package.json", { peerDependencies: { react: "19.1.0" } }),
    ]);
    assert.ok(failure !== null);
    assert.match(failure, /a\/package\.json/);
    assert.match(failure, /b\/package\.json/);
    assert.match(failure, /19\.2\.8/);
    assert.match(failure, /19\.1\.0/);
  });

  it("fails when a manifest does not pin the dep at all", () => {
    const failure = checkRule(rule, [
      manifest("a/package.json", { dependencies: { react: "19.2.8" } }),
      manifest("b/package.json", { dependencies: {} }),
    ]);
    assert.ok(failure !== null);
    assert.match(failure, /b\/package\.json/);
  });

  // Equality is not the contract; exactness is. Two workspaces on the same caret range
  // resolve it separately, so a release between the two installs still splits React.
  it("fails when both manifests carry the same non-exact range", () => {
    const failure = checkRule(rule, [
      manifest("a/package.json", { dependencies: { react: "^19.2.8" } }),
      manifest("b/package.json", { peerDependencies: { react: "^19.2.8" } }),
    ]);
    assert.ok(failure !== null);
    assert.match(failure, /exact version/);
    assert.match(failure, /\^19\.2\.8/);
  });

  it("fails when only one manifest carries a range", () => {
    const failure = checkRule(rule, [
      manifest("a/package.json", { dependencies: { react: "19.2.8" } }),
      manifest("b/package.json", { dependencies: { react: "~19.2.8" } }),
    ]);
    assert.ok(failure !== null);
    assert.match(failure, /exact version/);
  });
});

describe("isExactVersion", () => {
  it("accepts a bare semver", () => {
    assert.equal(isExactVersion("19.2.8"), true);
  });

  it("accepts a prerelease and build metadata", () => {
    assert.equal(isExactVersion("19.2.8-canary.3"), true);
    assert.equal(isExactVersion("19.2.8+build.1"), true);
  });

  it("rejects every range operator", () => {
    for (const version of [
      "^19.2.8",
      "~19.2.8",
      ">=19.2.8",
      "19.2.x",
      "19.x",
      "*",
      "latest",
      "19.2.8 || 20.0.0",
      "workspace:*",
    ]) {
      assert.equal(isExactVersion(version), false, version);
    }
  });
});

describe("PIN_RULES", () => {
  it("declares at least the react rule across email-react and ui", () => {
    const react = PIN_RULES.find((rule) => rule.dep === "react");
    assert.ok(react !== undefined);
    assert.ok(react.files.includes("modules/email-react/files/package.json"));
    assert.ok(
      react.files.includes(
        "packages/cli/templates/base/packages/ui/package.json"
      )
    );
  });

  it("covers @types/react in every manifest a project can hold", () => {
    const types = PIN_RULES.find((rule) => rule.dep === "@types/react");
    const pinned = [
      ...globSync("modules/*/files/package.json", { cwd: ROOT }),
      ...globSync(
        "packages/cli/templates/base/{apps,packages}/*/package.json",
        {
          cwd: ROOT,
        }
      ),
    ].filter((file) => {
      const json = JSON.parse(
        readFileSync(join(ROOT, file), "utf-8")
      ) as Record<string, unknown>;
      return readPin(json, "@types/react") !== undefined;
    });
    assert.deepEqual(types?.files.toSorted(), pinned.toSorted());
  });

  // Issue #186. `@astrojs/cloudflare` takes the vite plugin through a range, and the
  // plugin refuses to start against a wrangler older than its own release. The web
  // template pins the plugin to hold that range, and the pin is only right while it
  // matches the plugin and the wrangler that the api module ships.
  it("holds wrangler to one version in every Cloudflare workspace", () => {
    const wrangler = PIN_RULES.find((rule) => rule.dep === "wrangler");
    assert.ok(wrangler !== undefined);
    for (const file of [
      "packages/cli/templates/base/apps/web/package.json",
      "modules/api/files/package.json",
      "modules/admin/files/package.json",
    ]) {
      assert.ok(wrangler.files.includes(file), `wrangler rule misses ${file}`);
    }
  });

  it("holds @cloudflare/vite-plugin to one version across web and api", () => {
    const plugin = PIN_RULES.find(
      (rule) => rule.dep === "@cloudflare/vite-plugin"
    );
    assert.ok(plugin !== undefined);
    assert.ok(
      plugin.files.includes("packages/cli/templates/base/apps/web/package.json")
    );
    assert.ok(plugin.files.includes("modules/api/files/package.json"));
  });

  // Issue #152. The repo lints and formats shipped files the way a project does, which
  // only holds while both run the same oxlint, Prettier and Ultracite.
  it("holds the lint toolchain to the template's versions", () => {
    for (const dep of [
      "oxlint",
      "oxlint-tsgolint",
      "prettier",
      "prettier-plugin-astro",
      "prettier-plugin-tailwindcss",
      "ultracite",
    ]) {
      const rule = PIN_RULES.find((entry) => entry.dep === dep);
      assert.ok(rule !== undefined, `no pin rule for ${dep}`);
      assert.ok(rule.files.includes("package.json"));
      assert.ok(
        rule.files.includes("packages/cli/templates/base/package.json")
      );
    }
  });

  it("names at least two manifests per rule", () => {
    for (const rule of PIN_RULES) {
      assert.ok(rule.files.length >= 2, `${rule.dep} needs two manifests`);
    }
  });
});
