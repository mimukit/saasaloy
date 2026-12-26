// Guards the provider contract suites (#245): a capability that ships
// `src/testing/contract.ts` has every one of its providers call it, in a test that reaches a
// project with testing on. A provider with no such test passes its own tests and still breaks
// the rule a caller relies on.
//
// The capabilities come from the descriptors: a module that declares its own `<name>.providers`
// table ships a suite, or has a reason in `NO_SUITE`. So a new capability cannot skip it.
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

/** Capabilities with providers and no suite yet. Take a row out when its suite lands. */
const NO_SUITE: Record<string, string> = {
  ai: "Plan 0080 names no suite for it, and #245 built none.",
  subscription: "Plan 0080 names no suite for it, and #245 built none.",
};

/** The capabilities that take providers, by the table each one declares. */
const withProviders = descriptors
  .filter(({ name }) => {
    const { tables = [] } = JSON.parse(
      read(`modules/${name}/registry-item.json`)
    ) as { tables?: { id: string }[] };
    return tables.some(({ id }) => id === `${name}.providers`);
  })
  .map(({ name }) => name);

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
  it("cover every capability that takes providers", () => {
    assert.deepEqual(
      withProviders.filter(
        (name) => !capabilities.includes(name) && NO_SUITE[name] === undefined
      ),
      [],
      "ship src/testing/contract.ts, as modules/sms does"
    );
    assert.deepEqual(
      Object.keys(NO_SUITE).filter(
        (name) => !withProviders.includes(name) || capabilities.includes(name)
      ),
      [],
      "a reason names a capability that needs none"
    );
    assert.ok(providers.length >= 25, `found only ${providers.length}`);
  });

  it("are called by each provider in a test it ships", () => {
    const silent = providers.filter(
      ({ capability, name }) =>
        !files.some(
          (file) =>
            file.module === name &&
            file.target.endsWith(".test.ts") &&
            file.entry.when?.testing === true &&
            read(file.source).includes(`${capability}Contract(`)
        )
    );
    assert.deepEqual(
      silent.map(
        ({ capability, name }) => `${name} never calls ${capability}Contract`
      ),
      []
    );
  });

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
