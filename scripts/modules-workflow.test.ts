// Tests for `.github/workflows/modules.yml`, the scheduled check of every module. The
// workflow builds its matrix from `scaffold-check.ts --all --list`, so a module counts
// as checked only while `plannedProjects` puts it in a project. A new module directory
// that no project holds fails here, before a schedule skips it unnoticed.
//
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { readModules } from "./release-smoke.ts";
import { plannedProjects } from "./scaffold-check.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MODULES_DIR = join(ROOT, "modules");
const WORKFLOW = readFileSync(
  join(ROOT, ".github/workflows/modules.yml"),
  "utf-8"
);

const moduleDirs = readdirSync(MODULES_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .toSorted();

describe("the modules workflow", () => {
  it("plans its matrix from every module and checks each project by name", () => {
    assert.match(WORKFLOW, /scaffold-check\.ts --list --all/);
    assert.match(WORKFLOW, /scaffold-check\.ts --all "--project=\$PROJECT"/);
    assert.match(WORKFLOW, /fromJSON\(needs\.plan\.outputs\.projects\)/);
  });

  it("runs on a schedule and by hand, never on a push", () => {
    assert.match(WORKFLOW, /^ {2}schedule:$/m);
    assert.match(WORKFLOW, /^ {2}workflow_dispatch:$/m);
    assert.doesNotMatch(WORKFLOW, /^ {2}(push|pull_request):/m);
  });

  it("runs every journey spec", () => {
    assert.match(WORKFLOW, /run: pnpm verify:e2e$/m);
  });

  it("runs deps:check", () => {
    assert.match(WORKFLOW, /- run: pnpm deps:check$/m);
  });

  it("holds every module directory under modules/ in some project", async () => {
    for (const name of moduleDirs) {
      assert.ok(
        existsSync(join(MODULES_DIR, name, "registry-item.json")),
        `modules/${name} has no registry-item.json`
      );
    }
    const projects = plannedProjects(await readModules(MODULES_DIR), {
      all: true,
      modules: undefined,
      project: undefined,
    });
    const covered = new Set(projects.flatMap((project) => project.modules));
    const missing = moduleDirs.filter((name) => !covered.has(name));
    assert.deepEqual(missing, [], `in no project: ${missing.join(", ")}`);
  });

  it("gives every project its own name, so each matrix job checks a distinct one", async () => {
    const names = plannedProjects(await readModules(MODULES_DIR), {
      all: true,
      modules: undefined,
      project: undefined,
    }).map((project) => project.name);
    assert.equal(new Set(names).size, names.length);
  });
});
