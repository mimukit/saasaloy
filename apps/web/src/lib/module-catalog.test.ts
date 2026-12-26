import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  catalogCounts,
  catalogRows,
  moduleTier,
  parentOf,
} from "./module-catalog.ts";
import type { RegistryDescriptor } from "./module-catalog.ts";

const providersRow = { table: "email.providers" };

function descriptor(fields: Partial<RegistryDescriptor>): RegistryDescriptor {
  return { name: "x", type: "saasaloy:feature", stage: "mvp", ...fields };
}

describe("moduleTier", () => {
  it("reads a module with conflictsWith as a driver", () => {
    assert.equal(
      moduleTier(descriptor({ conflictsWith: ["api-keys-organization"] })),
      "driver"
    );
  });

  it("reads a module another module names in requiresOneOf as a driver", () => {
    assert.equal(
      moduleTier(
        descriptor({ name: "database-postgres" }),
        new Set(["database-postgres"])
      ),
      "driver"
    );
  });

  it("reads a module that adds a row to a providers table as a provider", () => {
    assert.equal(
      moduleTier(descriptor({ entries: [providersRow] })),
      "provider"
    );
  });

  it("does not read a row of another table as a provider", () => {
    assert.equal(
      moduleTier(
        descriptor({
          entries: [{ table: "auth.plugins" }],
        })
      ),
      "feature"
    );
  });

  it("reads a plain saasaloy:capability as a capability", () => {
    assert.equal(
      moduleTier(descriptor({ type: "saasaloy:capability" })),
      "capability"
    );
  });

  it("reads a plain saasaloy:feature as a feature", () => {
    assert.equal(
      moduleTier(descriptor({ type: "saasaloy:feature" })),
      "feature"
    );
  });

  it("reads a module that is both a driver and a provider as a driver", () => {
    assert.equal(
      moduleTier(
        descriptor({ conflictsWith: ["other"], entries: [providersRow] })
      ),
      "driver"
    );
  });

  it("throws on a type it does not know", () => {
    assert.throws(() => moduleTier(descriptor({ type: "saasaloy:other" })));
  });

  // A rule that checks `type` first reads both of these by their type, not as drivers.
  it("reads a module with conflictsWith and no requiresOneOf listing as a driver", () => {
    assert.equal(
      moduleTier(
        descriptor({ name: "store-db", conflictsWith: ["store-kv"] }),
        new Set(["other-driver"])
      ),
      "driver"
    );
  });

  it("reads a saasaloy:capability listed in a requiresOneOf as a driver", () => {
    assert.equal(
      moduleTier(
        descriptor({ name: "ai-sdk", type: "saasaloy:capability" }),
        new Set(["ai-sdk"])
      ),
      "driver"
    );
  });
});

describe("parentOf", () => {
  it("picks the longest dependsOn entry the name starts with", () => {
    assert.equal(
      parentOf(
        descriptor({
          name: "payment-bkash-personal",
          dependsOn: ["kv", "payment", "payment-bkash"],
        })
      ),
      "payment-bkash"
    );
  });

  it("throws when no dependsOn entry prefixes the name", () => {
    assert.throws(() =>
      parentOf(descriptor({ name: "ai-sdk", dependsOn: ["api"] }))
    );
  });
});

describe("catalogRows", () => {
  it("orders tiles by stage, then capabilities first, then by name", () => {
    const rows = catalogRows([
      descriptor({ name: "z-feature", stage: "validate" }),
      descriptor({ name: "b-cap", type: "saasaloy:capability" }),
      descriptor({ name: "a-feature" }),
      descriptor({
        name: "y-cap",
        type: "saasaloy:capability",
        stage: "validate",
      }),
      descriptor({ name: "c-scale", stage: "scale" }),
    ]);
    assert.deepEqual(
      rows.map((row) => row.name),
      ["y-cap", "z-feature", "b-cap", "a-feature", "c-scale"]
    );
  });

  it("puts each provider and driver on its parent's tile, by name", () => {
    const rows = catalogRows([
      descriptor({ name: "email", type: "saasaloy:capability" }),
      descriptor({
        name: "email-plunk",
        dependsOn: ["email"],
        entries: [providersRow],
      }),
      descriptor({
        name: "email-console",
        dependsOn: ["email"],
        entries: [providersRow],
      }),
      descriptor({ name: "keys" }),
      descriptor({
        name: "keys-user",
        dependsOn: ["auth", "keys"],
        conflictsWith: ["keys-org"],
      }),
    ]);
    assert.deepEqual(rows, [
      {
        name: "email",
        description: "",
        tier: "capability",
        stage: "mvp",
        needs: [],
        variants: [
          { name: "email-console", label: "console", tier: "provider" },
          { name: "email-plunk", label: "plunk", tier: "provider" },
        ],
      },
      {
        name: "keys",
        description: "",
        tier: "feature",
        stage: "mvp",
        needs: [],
        variants: [{ name: "keys-user", label: "user", tier: "driver" }],
      },
    ]);
  });

  it("lists the needs that have a tile, in dependsOn order", () => {
    const rows = catalogRows([
      descriptor({ name: "logger", type: "saasaloy:capability" }),
      descriptor({
        name: "logger-console",
        dependsOn: ["logger"],
        entries: [providersRow],
      }),
      descriptor({ name: "database", type: "saasaloy:capability" }),
      descriptor({
        name: "api",
        type: "saasaloy:capability",
        dependsOn: ["logger", "logger-console", "database"],
      }),
    ]);
    assert.deepEqual(rows.find((row) => row.name === "api")?.needs, [
      "logger",
      "database",
    ]);
  });

  it("picks the longest dependsOn prefix as the parent", () => {
    const rows = catalogRows([
      descriptor({ name: "api" }),
      descriptor({ name: "api-keys" }),
      descriptor({
        name: "api-keys-user",
        dependsOn: ["api", "api-keys"],
        conflictsWith: ["api-keys-org"],
      }),
    ]);
    assert.equal(
      rows.find((row) => row.name === "api-keys")?.variants.length,
      1
    );
  });

  it("throws on a provider whose name matches no dependsOn entry", () => {
    assert.throws(() =>
      catalogRows([
        descriptor({ name: "email" }),
        descriptor({
          name: "mail-plunk",
          dependsOn: ["email"],
          entries: [providersRow],
        }),
      ])
    );
  });

  it("throws on a provider whose parent is not in the registry", () => {
    assert.throws(() =>
      catalogRows([
        descriptor({
          name: "email-plunk",
          dependsOn: ["email"],
          entries: [providersRow],
        }),
      ])
    );
  });

  it("throws on a stage it does not know", () => {
    assert.throws(() => catalogRows([descriptor({ stage: "later" })]));
  });
});

describe("catalogCounts", () => {
  it("counts the tiles and their variants by tier", () => {
    const rows = catalogRows([
      descriptor({ name: "email", type: "saasaloy:capability" }),
      descriptor({
        name: "email-plunk",
        dependsOn: ["email"],
        entries: [providersRow],
      }),
      descriptor({ name: "teams" }),
    ]);
    assert.deepEqual(catalogCounts(rows), {
      capability: 1,
      feature: 1,
      provider: 1,
      driver: 0,
    });
  });
});

// The README's Modules table lists the providers and drivers by hand. The registry must
// produce the same two sets, or the page and the README disagree.
describe("the real registry", () => {
  const modulesDir = join(import.meta.dirname, "../../../../modules");
  const descriptors = readdirSync(modulesDir)
    .map((name) => join(modulesDir, name, "registry-item.json"))
    .filter((path) => existsSync(path))
    .map(
      (path) => JSON.parse(readFileSync(path, "utf-8")) as RegistryDescriptor
    );
  const rows = catalogRows(descriptors);
  const namesOf = (tier: string) =>
    rows
      .flatMap((row) => [row, ...row.variants])
      .filter((module) => module.tier === tier)
      .map((module) => module.name)
      .toSorted();

  it("shows every registry-item.json once, as a tile or a chip", () => {
    const counts = catalogCounts(rows);
    assert.equal(
      Object.values(counts).reduce((sum, n) => sum + n, 0),
      descriptors.length
    );
  });

  it("gives the README's providers and drivers", () => {
    assert.deepEqual(namesOf("provider"), [
      "ai-gateway",
      "ai-mock",
      "email-cloudflare",
      "email-console",
      "email-plunk",
      "email-reloop",
      "email-resend",
      "email-ses",
      "kv-cloudflare",
      "kv-memory",
      "kv-upstash",
      "logger-console",
      "payment-bkash",
      "payment-console",
      "payment-manual",
      "payment-sslcommerz",
      "push-console",
      "push-expo",
      "queue-cloudflare",
      "queue-memory",
      "sms-bulksmsdhaka",
      "sms-console",
      "sms-growaloy",
      "sms-khudebarta",
      "sms-whiteinfobd",
      "storage-cloudflare",
      "storage-memory",
      "subscription-console",
      "subscription-stripe",
    ]);
    assert.deepEqual(namesOf("driver"), [
      "ai-sdk",
      "api-keys-organization",
      "api-keys-user",
      "database-postgres",
    ]);
  });
});
