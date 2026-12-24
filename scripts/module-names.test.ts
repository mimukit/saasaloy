// Guards the module-name rule in AGENTS.md: a module name is singular (`payment`,
// `subscription`), while its tables stay plural (`subscriptions`). A plural name makes the
// module and its table read the same, and `saasaloy add` takes the name verbatim, so a
// renamed module costs every installed project a migration (ADR 0045 did one for
// `billing`). The folder under `modules/` and the descriptor's `name` must agree, because the
// CLI resolves a module by its folder and records it by its `name`.
//
// English has no rule a regex can hold, so this test flags any name segment that ends in
// "s" or is a known irregular plural, and two lists below carry the reviewed exceptions.
//
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MODULES = join(ROOT, "modules");

/** Name segments that end in "s" and are singular. */
const SINGULAR_ENDING_IN_S: Readonly<Record<string, string>> = {
  cms: "content management system, one system",
  eas: "Expo Application Services, a vendor's product name",
  ses: "Amazon Simple Email Service, a vendor's product name",
  sms: "short message service, one service",
  postgres: "the database's product name",
};

/**
 * Modules whose plural name predates the rule. Renaming one moves the name in every
 * installed project's `saasaloy.json`, so each waits for its own migration, as `billing` did.
 */
const PLURAL_BEFORE_THE_RULE: Readonly<Record<string, string>> = {
  "api-keys":
    "shipped 2026-08-27; Better Auth's plugin is `apiKey` and the route is `/api-keys`",
  "api-keys-organization":
    "a driver of `api-keys`, and a driver repeats its capability's name",
  "api-keys-user":
    "a driver of `api-keys`, and a driver repeats its capability's name",
  "feature-flags": "shipped 2026-09-01; its package is `@repo/feature-flags`",
  "file-uploads": "shipped 2026-09-08; its package is `@repo/file-uploads`",
  teams:
    "shipped 2026-09-23; Better Auth's plugin calls the concept organizations",
  validators: "shipped 2026-09-09; its package is `@repo/validators`",
};

const IRREGULAR_PLURALS = new Set([
  "children",
  "criteria",
  "data",
  "indices",
  "media",
  "men",
  "people",
  "women",
]);

/** The segments of `name` that read as plural and no list excuses. */
function pluralSegments(name: string): string[] {
  if (name in PLURAL_BEFORE_THE_RULE) {
    return [];
  }
  return name
    .split("-")
    .filter(
      (segment) =>
        (segment.endsWith("s") && !(segment in SINGULAR_ENDING_IN_S)) ||
        IRREGULAR_PLURALS.has(segment)
    );
}

function moduleProblems(folder: string, descriptorName: unknown): string[] {
  const problems: string[] = [];
  if (descriptorName !== folder) {
    problems.push(
      `modules/${folder}/registry-item.json: "name" is ${JSON.stringify(descriptorName)}; it must equal the folder name "${folder}"`
    );
  }
  const plural = pluralSegments(folder);
  if (plural.length > 0) {
    problems.push(
      `modules/${folder}: "${plural.join('", "')}" reads as plural; name the module in the singular (AGENTS.md), or, for a singular word that ends in "s", add it to SINGULAR_ENDING_IN_S in scripts/module-names.test.ts with the reason`
    );
  }
  return problems;
}

describe("pluralSegments", () => {
  it("accepts singular names and singular words that end in s", () => {
    for (const name of [
      "payment",
      "subscription",
      "sms-console",
      "database-postgres",
      "cms",
    ]) {
      assert.deepEqual(pluralSegments(name), [], name);
    }
  });

  it("flags a plural segment and an irregular plural", () => {
    assert.deepEqual(pluralSegments("payments"), ["payments"]);
    assert.deepEqual(pluralSegments("email-templates"), ["templates"]);
    assert.deepEqual(pluralSegments("people"), ["people"]);
  });

  it("excuses only the reviewed plural names", () => {
    assert.deepEqual(pluralSegments("api-keys"), []);
    assert.deepEqual(pluralSegments("api-keys-team"), ["keys"]);
  });
});

describe("every module", () => {
  const folders = readdirSync(MODULES).filter((name) =>
    existsSync(join(MODULES, name, "registry-item.json"))
  );

  it("finds the modules", () => {
    assert.ok(folders.includes("payment"), "modules/payment was not scanned");
  });

  it("has a singular name that its descriptor repeats", () => {
    const problems = folders.flatMap((folder) => {
      const descriptor = JSON.parse(
        readFileSync(join(MODULES, folder, "registry-item.json"), "utf-8")
      ) as { name?: unknown };
      return moduleProblems(folder, descriptor.name);
    });
    assert.deepEqual(problems, []);
  });

  it("lists in PLURAL_BEFORE_THE_RULE only modules that exist", () => {
    const stale = Object.keys(PLURAL_BEFORE_THE_RULE).filter(
      (name) => !folders.includes(name)
    );
    assert.deepEqual(
      stale,
      [],
      "remove these entries from PLURAL_BEFORE_THE_RULE in scripts/module-names.test.ts: the module is gone or renamed"
    );
  });
});
