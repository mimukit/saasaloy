// Guards the clean-script rule in AGENTS.md: every workspace a scaffold writes ships a
// `clean` script backed by an exact-pinned `rimraf`. `rm -rf` fails on Windows shells, and a
// range-pinned `rimraf` escapes `pnpm deps:check`, which reads exact pins only (ADR 0016).
// The template's root `clean` runs `turbo run clean`, so a workspace without the script is
// silently skipped and its build output survives a clean.
//
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const EXACT = /^\d+\.\d+\.\d+$/;
const RM = /(?:^|[\s;&|(])rm\s+-[a-zA-Z]*[rR]/;

interface Manifest {
  scripts?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function manifests(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" ? [] : manifests(path);
    }
    return entry.name === "package.json" ? [path] : [];
  });
}

/** One problem per broken rule in one workspace manifest. */
function cleanProblems(path: string, manifest: Manifest): string[] {
  const problems: string[] = [];
  const clean = manifest.scripts?.clean;
  if (clean === undefined) {
    problems.push(
      `${path}: add a "clean" script that runs rimraf over what this workspace generates (dist, .wrangler, "*.tsbuildinfo")`
    );
  } else if (!/\brimraf\b/.test(clean)) {
    problems.push(
      `${path}: the "clean" script must call rimraf; it runs "${clean}"`
    );
  }
  for (const [name, command] of Object.entries(manifest.scripts ?? {})) {
    if (RM.test(command)) {
      problems.push(
        `${path}: the "${name}" script runs rm -r, which fails on Windows; use rimraf`
      );
    }
  }
  const rimraf = manifest.devDependencies?.rimraf;
  if (rimraf === undefined) {
    problems.push(
      `${path}: add "rimraf" to devDependencies at the exact version the other workspaces pin`
    );
  } else if (!EXACT.test(rimraf)) {
    problems.push(
      `${path}: pin devDependencies.rimraf to an exact version, not "${rimraf}"`
    );
  }
  return problems;
}

describe("cleanProblems", () => {
  const good: Manifest = {
    scripts: { clean: 'rimraf -g dist "*.tsbuildinfo"' },
    devDependencies: { rimraf: "6.1.3" },
  };

  it("accepts a rimraf clean script with an exact pin", () => {
    assert.deepEqual(cleanProblems("p", good), []);
  });

  it("rejects a missing script, rm -rf, a range pin and a missing pin", () => {
    assert.match(
      cleanProblems("p", { ...good, scripts: {} })[0] ?? "",
      /add a "clean"/
    );
    assert.equal(
      cleanProblems("p", { ...good, scripts: { clean: "rm -rf dist" } }).length,
      2
    );
    assert.match(
      cleanProblems("p", {
        ...good,
        devDependencies: { rimraf: "^6.1.3" },
      })[0] ?? "",
      /exact version/
    );
    assert.match(
      cleanProblems("p", { ...good, devDependencies: {} })[0] ?? "",
      /add "rimraf"/
    );
  });
});

describe("every scaffolded workspace", () => {
  const modules = join(ROOT, "modules");
  const files = [
    ...manifests(join(ROOT, "packages/cli/templates/base")),
    ...readdirSync(modules).flatMap((name) =>
      manifests(join(modules, name, "files"))
    ),
  ];

  it("finds the template's and the modules' manifests", () => {
    for (const path of [
      "packages/cli/templates/base/package.json",
      "packages/cli/templates/base/apps/web/package.json",
      "modules/api/files/package.json",
    ]) {
      assert.ok(
        files.some((file) => file.endsWith(join(path))),
        `${path} was not scanned`
      );
    }
  });

  it("ships a rimraf clean script and an exact rimraf pin", () => {
    const problems = files.flatMap((file) =>
      cleanProblems(
        relative(ROOT, file),
        JSON.parse(readFileSync(file, "utf-8")) as Manifest
      )
    );
    assert.deepEqual(problems, []);
  });
});
