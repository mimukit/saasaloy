#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

// `pnpm ci:prepare`. It lists the steps itself instead of passing pnpm a script pattern:
// pnpm 12 does not match a pattern with a lookahead, and `--if-present` turns that into a
// green run with no step.

const PREFIX = "ci:prepare:";
const ENV_STEP = `${PREFIX}env`;
const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");

function fail(message: string, code = 1): never {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const manifest: unknown = JSON.parse(
  readFileSync(path.join(ROOT, "package.json"), "utf-8")
);
const scripts =
  isRecord(manifest) && isRecord(manifest.scripts) ? manifest.scripts : {};

if (!(ENV_STEP in scripts)) {
  fail(`ci:prepare: the root package.json has no \`${ENV_STEP}\` script.`);
}

// The other steps may read the `.env` files that the env step writes.
const steps = [
  ENV_STEP,
  ...Object.keys(scripts).filter(
    (name) => name.startsWith(PREFIX) && name !== ENV_STEP
  ),
];
process.stdout.write(`ci:prepare: ${steps.join(", ")}\n`);

for (const step of steps) {
  const { status, error } = spawnSync("pnpm", ["run", step], {
    cwd: ROOT,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (status !== 0) {
    // `status` is null when pnpm did not start or a signal ended it.
    fail(
      `ci:prepare: ${step} failed${error ? `: ${error.message}` : "."}`,
      status ?? 1
    );
  }
}
