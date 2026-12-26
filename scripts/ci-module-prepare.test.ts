// The `ci` module's `ci:prepare` command, run by the pnpm version the base template pins.
// pnpm changed which script patterns it accepts between two majors, and a pattern it does
// not match can exit 0, so only a real run proves that the steps execute (issue #461).
//
// Run it with `node --test scripts/ci-module-prepare.test.ts` or `pnpm test:scripts`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const ROOT = path.join(import.meta.dirname, "..");
const PREFIX = "ci:prepare:";

interface Descriptor {
  patches?: { kind: string; name?: string; value?: string }[];
  files?: { path: string; target: string }[];
  scaffolds?: { aliases?: Record<string, string> }[];
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(path.join(ROOT, file), "utf-8"));
}

const ci = readJson("modules/ci/registry-item.json") as Descriptor;
const { packageManager } = readJson(
  "packages/cli/templates/base/package.json"
) as { packageManager: string };

/** Every `ci:prepare:<name>` script some module patches into the root package.json. */
const moduleSteps = globSync("modules/*/registry-item.json", { cwd: ROOT })
  .flatMap((file) => (readJson(file) as Descriptor).patches ?? [])
  .filter((patch) => patch.kind === "package-json-script")
  .flatMap(({ name }) => (name?.startsWith(PREFIX) ? [name] : []));

const temporary: string[] = [];
after(() => {
  for (const dir of temporary) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A project with the real `ci:prepare` command and the given steps as its other scripts. */
function project(steps: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "saasaloy-ci-prepare-"));
  temporary.push(dir);
  const command = ci.patches?.find((patch) => patch.name === "ci:prepare");
  assert.ok(command?.value, "modules/ci patches no `ci:prepare` script");
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({
      name: "ci-prepare-probe",
      private: true,
      type: "module",
      packageManager,
      scripts: { ...steps, "ci:prepare": command.value },
    })
  );
  const aliases = Object.assign(
    {},
    ...(ci.scaffolds ?? []).map((scaffold) => scaffold.aliases)
  ) as Record<string, string>;
  for (const file of ci.files ?? []) {
    const [alias = "", ...rest] = file.target.split("/");
    const folder = aliases[alias];
    assert.ok(folder, `modules/ci registers no ${alias} alias`);
    const target = path.join(dir, folder, ...rest);
    mkdirSync(path.dirname(target), { recursive: true });
    cpSync(path.join(ROOT, "modules/ci", file.path), target);
  }
  return dir;
}

function pnpm(dir: string, args: string[]) {
  const result = spawnSync("pnpm", args, {
    cwd: dir,
    encoding: "utf-8",
    shell: process.platform === "win32",
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

/** A step that appends its own name to `ran.log`. */
function logs(name: string): string {
  return `echo ${name}>> ran.log`;
}

function stepsOf(names: string[]): Record<string, string> {
  return Object.fromEntries(names.map((name) => [name, logs(name)]));
}

function ran(dir: string): string[] {
  return readFileSync(path.join(dir, "ran.log"), "utf-8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

describe("the ci module's `ci:prepare` command", () => {
  it("runs on the pnpm version the base template pins", () => {
    const { output } = pnpm(project({}), ["--version"]);
    assert.equal(`pnpm@${output.trim()}`, packageManager);
  });

  it("runs every module's step, with ci:prepare:env first and once", () => {
    assert.ok(
      moduleSteps.some((name) => name !== "ci:prepare:env"),
      "no module adds a `ci:prepare:<name>` step"
    );
    // The names that share a prefix with `env` are the ones a hand-written pattern drops.
    const others = [
      ...moduleSteps.filter((name) => name !== "ci:prepare:env"),
      "ci:prepare:e",
      "ci:prepare:en",
      "ci:prepare:env-extra",
      "ci:prepare:env:extra",
    ];
    const dir = project(stepsOf([...others, "ci:prepare:env"]));
    const { status, output } = pnpm(dir, ["ci:prepare"]);
    assert.equal(status, 0, output);
    const [first, ...rest] = ran(dir);
    assert.equal(first, "ci:prepare:env");
    assert.deepEqual(rest, others);
  });

  it("passes when ci:prepare:env is the only step", () => {
    const dir = project(stepsOf(["ci:prepare:env"]));
    const { status, output } = pnpm(dir, ["ci:prepare"]);
    assert.equal(status, 0, output);
    assert.deepEqual(ran(dir), ["ci:prepare:env"]);
  });

  it("fails with the exit code of a failed step and runs no later step", () => {
    const dir = project({
      ...stepsOf(["ci:prepare:env", "ci:prepare:a"]),
      "ci:prepare:b": "exit 3",
      ...stepsOf(["ci:prepare:c"]),
    });
    const { status, output } = pnpm(dir, ["ci:prepare"]);
    assert.equal(status, 3, output);
    assert.match(output, /ci:prepare:b failed/);
    assert.deepEqual(ran(dir), ["ci:prepare:env", "ci:prepare:a"]);
  });

  it("fails before any other step when ci:prepare:env fails", () => {
    const dir = project({
      "ci:prepare:env": "exit 4",
      ...stepsOf(["ci:prepare:a"]),
    });
    assert.equal(pnpm(dir, ["ci:prepare"]).status, 4);
    assert.throws(() => ran(dir), { code: "ENOENT" });
  });

  it("fails when the project has no ci:prepare:env script", () => {
    const dir = project(stepsOf(["ci:prepare:a"]));
    const { status, output } = pnpm(dir, ["ci:prepare"]);
    assert.notEqual(status, 0);
    assert.match(output, /ci:prepare:env/);
    assert.throws(() => ran(dir), { code: "ENOENT" });
  });
});
