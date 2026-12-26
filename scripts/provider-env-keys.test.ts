// Checks the conditional env keys of every provider module through the real `createEnv`
// (#390, #394): a vendor's blank keys pass while another provider is selected, and the gate
// names each of them once `<CAP>_PROVIDER` selects that vendor.
//
// The rows come from the descriptors, so a new provider is covered with no edit here. A
// provider module is one with a row in a capability's `<cap>.providers` table, and its name in
// `<CAP>_PROVIDER` is the module name without the `<cap>-` prefix.
//
// The keys expected of a provider are its `envVars` minus `envOptional`, never its
// `envRequiredWhen`. A condition deleted from both the descriptor and the preset would take its
// own expectation with it. `env-presets.test.ts` compares the two condition lists with each
// other. A core's conditional key does come from the core's `envRequiredWhen`, so the core
// states that rule in a test of its own, as `email` does in `src/env-preset.test.ts`.
//
// A provider keeps its own `files/env.test.ts` only for what a descriptor cannot state: the
// format of a value, or a default.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createEnv,
  EnvValidationError,
  flatten,
} from "../packages/cli/templates/base/packages/env/src/define.ts";
import type {
  EnvCondition,
  EnvPreset,
} from "../packages/cli/templates/base/packages/env/src/define.ts";
import { validateSync } from "../packages/cli/templates/base/packages/env/src/schema.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MODULES = join(ROOT, "modules");

/** The providers a project develops on with no vendor account. They need no conditional key. */
const LOCAL = new Set(["console", "memory", "mock"]);

/** The capabilities whose `<CAP>_PROVIDER` is a comma list. */
const LISTS = new Set(["payment"]);

/** Values to fill a key with. The first one the key's schema accepts is used. */
const SAMPLES = [
  "value",
  "https://example.com",
  "app@example.com",
  "us-east-1",
];

interface Entry {
  table: string;
  call?: string;
}

interface Descriptor {
  envVars?: Record<string, string>;
  envOptional?: string[];
  envRequiredWhen?: Record<string, EnvCondition>;
  entries?: Entry[];
  tables?: { id: string }[];
}

interface Row {
  module: string;
  capability: string;
  /** The provider's name in `<CAP>_PROVIDER`. */
  name: string;
  /** The names of the capability's other providers. */
  others: string[];
}

const descriptors = new Map<string, Descriptor>(
  readdirSync(MODULES)
    .filter((name) => existsSync(join(MODULES, name, "registry-item.json")))
    .toSorted()
    .map((name) => [
      name,
      JSON.parse(
        readFileSync(join(MODULES, name, "registry-item.json"), "utf-8")
      ) as Descriptor,
    ])
);

function descriptorOf(module: string): Descriptor {
  const descriptor = descriptors.get(module);
  assert.ok(descriptor, `modules/${module} has no registry-item.json`);
  return descriptor;
}

/** Every provider module, with the capability whose `<cap>.providers` table it registers in. */
function providers(): Omit<Row, "others">[] {
  return [...descriptors].flatMap(([module, descriptor]) => {
    const table = descriptor.entries?.find((entry) =>
      entry.table.endsWith(".providers")
    )?.table;
    if (table === undefined) {
      return [];
    }
    const capability = table.slice(0, -".providers".length);
    return [{ module, capability, name: module.slice(capability.length + 1) }];
  });
}

const all = providers();
const rows: Row[] = all
  .filter((row) => Object.keys(descriptorOf(row.module).envVars ?? {}).length)
  .map((row) => ({
    ...row,
    others: all
      .filter(
        (other) =>
          other.capability === row.capability && other.module !== row.module
      )
      .map((other) => other.name),
  }));

/** The preset a module's row in the `table` table registers, from the file it ships. */
async function presetOf(
  module: string,
  table: string,
  file: string
): Promise<EnvPreset> {
  const call = descriptorOf(module).entries?.find(
    (entry) => entry.table === table
  )?.call;
  assert.ok(
    call,
    `${module} declares envVars but has no ${table} row, so createEnv never checks them.`
  );
  const loaded = (await import(
    pathToFileURL(join(MODULES, module, "files", file)).href
  )) as Record<string, (() => EnvPreset) | undefined>;
  const preset = loaded[call];
  assert.ok(preset, `modules/${module}/files/${file} exports no ${call}`);
  return preset();
}

/** The keys a module declares and does not list as optional. */
function neededKeys(module: string): string[] {
  const { envVars = {}, envOptional = [] } = descriptorOf(module);
  return Object.keys(envVars).filter((key) => !envOptional.includes(key));
}

function holds(condition: EnvCondition, selected: string[]): boolean {
  return "is" in condition
    ? selected.includes(condition.is)
    : !selected.includes(condition.isNot);
}

/** The `KEY (module)` labels the gate must name when every key but the selector is blank. */
function expectedFailures(row: Row, selected: string[]): string[] {
  const control = controlKey(row);
  const conditions = descriptorOf(row.capability).envRequiredWhen ?? {};
  const local = selected.every((name) => LOCAL.has(name));
  const core = neededKeys(row.capability).filter((key) => {
    const condition = conditions[key];
    return (
      key !== control &&
      (condition === undefined || (!local && holds(condition, selected)))
    );
  });
  const own = selected.includes(row.name) ? neededKeys(row.module) : [];
  return [
    ...core.map((key) => `${key} (@repo/${row.capability})`),
    ...own.map((key) => `${key} (${row.module})`),
  ].toSorted();
}

function controlKey(row: Row): string {
  return `${row.capability.toUpperCase()}_PROVIDER`;
}

/** A value the preset's schema for `key` accepts. */
function sampleFor(preset: EnvPreset, key: string): string {
  const schema = flatten([preset]).find((part) => key in part.server)?.server[
    key
  ];
  assert.ok(schema, `${preset.module}'s preset does not declare ${key}`);
  const sample = SAMPLES.find((value) => !validateSync(schema, value).issues);
  assert.ok(
    sample,
    `${preset.module}'s ${key} accepts none of the SAMPLES in scripts/provider-env-keys.test.ts. Add a valid value for it.`
  );
  return sample;
}

async function load(row: Row) {
  // The core's `env-preset.ts` reads a generated table that `ts-resolve-hook.ts` answers as
  // empty, so the provider's preset is composed beside it.
  const core = await presetOf(
    row.capability,
    "api.envPresets",
    "src/env-preset.ts"
  );
  const own = await presetOf(
    row.module,
    `${row.capability}.envPresets`,
    "env.ts"
  );
  const env = createEnv({ extends: [core, own] });
  const blank = Object.fromEntries(
    [row.capability, row.module]
      .flatMap((module) => Object.keys(descriptorOf(module).envVars ?? {}))
      .map((key) => [key, ""])
  );
  const failures = (
    selected: string[],
    filled: Record<string, string> = {}
  ): string[] => {
    try {
      env({ ...blank, ...filled, [controlKey(row)]: selected.join(",") });
    } catch (error) {
      assert.ok(error instanceof EnvValidationError, String(error));
      return error.issues
        .map((issue) => `${issue.key} (${issue.module})`)
        .toSorted();
    }
    return [];
  };
  return { core, own, failures };
}

describe("provider env keys follow <CAP>_PROVIDER", () => {
  it("has a row for every provider module with a conditional key", () => {
    const covered = new Set(rows.map((row) => row.module));
    const conditional = [...descriptors]
      .filter(
        ([, descriptor]) =>
          descriptor.envRequiredWhen !== undefined &&
          // A capability core, such as `email` with EMAIL_FROM, is checked in the rows of
          // its providers.
          !descriptor.tables?.some((table) => table.id.endsWith(".providers"))
      )
      .map(([module]) => module);
    assert.ok(conditional.length > 0, "no module declares envRequiredWhen");
    assert.deepEqual(
      conditional.filter((module) => !covered.has(module)),
      [],
      "a module declares envRequiredWhen but has no row in a <cap>.providers table"
    );
  });

  for (const row of rows) {
    const { module, capability, name, others } = row;
    const control = controlKey(row);

    describe(module, () => {
      it(`needs none of its keys while ${control} selects another provider`, async () => {
        const { failures } = await load(row);
        assert.ok(others.length > 0, `${capability} has no other provider`);
        const selections = others.map((other) => [other]);
        if (LISTS.has(capability)) {
          selections.push(others);
        }
        for (const selected of selections) {
          assert.deepEqual(
            failures(selected),
            expectedFailures(row, selected),
            `${control}=${selected.join(",")}`
          );
        }
      });

      it(`names every blank key it needs while ${control} selects ${name}`, async () => {
        const { failures } = await load(row);
        const selections = [[name]];
        if (LISTS.has(capability)) {
          selections.push([...others, name]);
        }
        for (const selected of selections) {
          assert.deepEqual(
            failures(selected),
            expectedFailures(row, selected),
            `${control}=${selected.join(",")}`
          );
        }
      });

      it(`passes while ${control} selects ${name} and each needed key is set`, async () => {
        const { core, own, failures } = await load(row);
        const filled = Object.fromEntries([
          ...neededKeys(capability)
            .filter((key) => key !== control)
            .map((key) => [key, sampleFor(core, key)]),
          ...neededKeys(module).map((key) => [key, sampleFor(own, key)]),
        ]) as Record<string, string>;
        assert.deepEqual(failures([name], filled), []);
      });
    });
  }
});
