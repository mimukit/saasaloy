// Guards the provider contract suites (#245): a capability that ships
// `src/testing/contract.ts` has every one of its providers call it, in a test that reaches a
// project with testing on. A provider with no such test passes its own tests and still breaks
// the rule a caller relies on.
//
// The capabilities come from the descriptors, so a new suite brings its providers in with it.
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  readDescriptors,
  shippedFiles,
} from "../packages/cli/test/support/module-resolver.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), "utf-8");

const descriptors = readDescriptors();
const files = shippedFiles(descriptors);

/** The capabilities with a suite, such as `email`. */
const capabilities = files.flatMap(
  ({ target }) =>
    /^packages\/(?<name>[^/]+)\/src\/testing\/contract\.ts$/.exec(target)
      ?.groups?.name ?? []
);

const providers = capabilities.flatMap((capability) =>
  descriptors
    .filter(({ name }) => {
      const { entries = [] } = JSON.parse(
        read(`modules/${name}/registry-item.json`)
      ) as { entries?: { table: string }[] };
      return entries.some(({ table }) => table === `${capability}.providers`);
    })
    .map(({ name }) => ({ capability, name }))
);

describe("the provider contract suites", () => {
  it("cover the capabilities of plan 0080", () => {
    for (const name of [
      "email",
      "kv",
      "logger",
      "payment",
      "queue",
      "sms",
      "storage",
    ]) {
      assert.ok(capabilities.includes(name), `${name} ships no suite`);
    }
    assert.ok(providers.length >= 23, `found only ${providers.length}`);
  });

  // oxlint-disable-next-line vitest/prefer-each -- node:test's describe has no .each
  for (const { capability, name } of providers) {
    it(`${name} calls ${capability}Contract in a test it ships`, () => {
      const calls = files.filter(
        (file) =>
          file.module === name &&
          file.target.endsWith(".test.ts") &&
          file.entry.when?.testing === true &&
          read(file.source).includes(`${capability}Contract(`)
      );
      assert.ok(calls.length > 0, `modules/${name} ships no contract test`);
    });
  }

  it("ship only to a project with testing on", () => {
    const ungated = files
      .filter(
        ({ target }) =>
          target.startsWith("packages/workers-testing/") ||
          /^packages\/[^/]+\/src\/testing\/contract\.ts$/.test(target) ||
          target.endsWith(".fake.ts")
      )
      .filter(({ entry }) => entry.when?.testing !== true)
      .map(({ target }) => target);
    assert.deepEqual(ungated, []);
  });
});
