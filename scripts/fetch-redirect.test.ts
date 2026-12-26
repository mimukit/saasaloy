// Workers refuse `redirect: "error"`: `fetch` and `new Request` throw a TypeError before any
// request leaves, unless the project sets the `fetch_redirect_error` compatibility flag, and no
// shipped `wrangler.jsonc` does. Node accepts the value, so a unit test with a stubbed `fetch`
// passes while every call on a deployed Worker fails. This test reads the runtime source we
// ship and fails on the value. Use `redirect: "manual"` and refuse the 3xx in code.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { withoutComments } from "./source-imports.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const REDIRECT_ERROR = /\bredirect["']?\s*:\s*(["'`])error\1/;
const SOURCE = /\.(?:[cm]?[jt]sx?|astro)$/;
const TEST_FILE = /\.(?:test|vitest|spec)\.[cm]?[jt]sx?$/;

function refused(text: string): boolean {
  return REDIRECT_ERROR.test(withoutComments(text));
}

/** The runtime source under `folder`, without tests or a local install. */
function runtimeFiles(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf-8" })
    .filter((path) => SOURCE.test(path) && !TEST_FILE.test(path))
    .filter((path) => !path.split(sep).includes("node_modules"))
    .map((path) => join(folder, path));
}

const modules = join(ROOT, "modules");
const folders = [
  join(ROOT, "packages/cli/templates/base"),
  ...readdirSync(modules)
    .map((name) => join(modules, name, "files"))
    .filter((folder) => existsSync(folder)),
];
const shipped = folders.flatMap((folder) => runtimeFiles(folder));

describe("the fetch options we ship", () => {
  it("pass no redirect value that Workers refuse", () => {
    const failures = shipped
      .filter((file) => refused(readFileSync(file, "utf-8")))
      .map((file) => relative(ROOT, file));
    assert.deepEqual(failures, []);
  });

  it("are read from the providers and the base template", () => {
    const paths = shipped.map((file) => relative(ROOT, file));
    assert.ok(paths.includes("modules/email-resend/files/resend.ts"));
    assert.ok(paths.some((path) => path.startsWith("packages/cli/templates/")));
    assert.ok(paths.some((path) => path.endsWith(".astro")));
  });

  it("finds each quote style, and skips a comment and the accepted values", () => {
    assert.ok(refused('fetch(url, { redirect: "error" })'));
    assert.ok(refused("fetch(url, { 'redirect': 'error' })"));
    assert.ok(!refused('// Workers throw on `redirect: "error"`.'));
    assert.ok(!refused('fetch(url, { redirect: "manual" })'));
  });
});
