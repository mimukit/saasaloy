// The selection cases and the module coverage rule (issue #431). Run with
// `pnpm test:scripts`, or `node --test scripts/agent-bench/cases.test.ts`.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { MVP_MODULES } from "../scaffold-check.ts";
import {
  coverageProblems,
  isSelectionOnly,
  loadCases,
  loadModules,
  moduleFolders,
  namesModule,
  readCaseFiles,
} from "./cases.ts";
import type { LoadedCase, ModuleInfo } from "./cases.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

function module(name: string, extra: Partial<ModuleInfo> = {}): ModuleInfo {
  return { dependsOn: [], envVars: [], name, providerFor: [], ...extra };
}

const FIXTURE_MODULES = [
  module("storage", { envVars: ["STORAGE_PROVIDER"] }),
  module("storage-memory", {
    dependsOn: ["storage"],
    providerFor: ["storage"],
  }),
  module("waitlist"),
];

function fixtureCase(value: Record<string, unknown>): LoadedCase {
  return {
    file: "fixture.json",
    value: {
      env: [],
      id: "fixture",
      modules: ["waitlist"],
      need: "Collect sign-ups for the launch.",
      ...value,
    },
  };
}

const FIXTURE_CASES = [
  fixtureCase({ id: "early-list" }),
  fixtureCase({
    env: ["STORAGE_PROVIDER"],
    id: "files",
    modules: ["storage", "storage-memory"],
    need: "Keep small files in memory on my machine.",
    provider: { key: "STORAGE_PROVIDER", value: "memory" },
  }),
];

describe("the repo's cases", () => {
  it("are valid and cover every module under modules/", () => {
    const problems = coverageProblems({
      cases: readCaseFiles(ROOT),
      golden: MVP_MODULES,
      modules: loadModules(ROOT),
    });
    assert.deepEqual(problems, []);
  });

  it("load, and cover all 70 module folders", () => {
    const cases = loadCases(ROOT, MVP_MODULES);
    const covered = new Set(cases.flatMap((testCase) => testCase.modules));
    const folders = moduleFolders(ROOT);
    assert.equal(folders.length, 70);
    assert.deepEqual(
      folders.filter((name) => !covered.has(name)),
      []
    );
  });

  it("probe the local-provider cases of storage, ai, queue and kv", () => {
    const probed = loadCases(ROOT, MVP_MODULES)
      .filter((testCase) => testCase.probe !== undefined)
      .map((testCase) => testCase.provider?.key ?? "")
      .toSorted((a, b) => a.localeCompare(b));
    assert.deepEqual(probed, [
      "AI_PROVIDER",
      "KV_PROVIDER",
      "QUEUE_PROVIDER",
      "STORAGE_PROVIDER",
    ]);
  });
});

describe("coverageProblems", () => {
  it("passes the fixture cases", () => {
    assert.deepEqual(
      coverageProblems({
        cases: FIXTURE_CASES,
        golden: [],
        modules: FIXTURE_MODULES,
      }),
      []
    );
  });

  it("reports a module folder that no case expects", () => {
    const problems = coverageProblems({
      cases: FIXTURE_CASES,
      golden: [],
      modules: [...FIXTURE_MODULES, module("teams")],
    });
    assert.deepEqual(problems, [
      "modules/teams: no case in scripts/agent-bench/cases/ expects it",
    ]);
  });

  it("reports a case that names a module with no folder", () => {
    const problems = coverageProblems({
      cases: [
        ...FIXTURE_CASES,
        fixtureCase({ id: "ghost", modules: ["waitlist", "ghost"] }),
      ],
      golden: [],
      modules: FIXTURE_MODULES,
    });
    assert.deepEqual(problems, [
      'fixture.json [ghost]: names module "ghost", which has no folder under modules/',
    ]);
  });

  it("reports an allowed module with no folder, one the case expects and one the base holds", () => {
    const problems = coverageProblems({
      cases: [
        ...FIXTURE_CASES,
        fixtureCase({
          allowed: ["ghost", "waitlist", "storage"],
          id: "allows",
        }),
      ],
      golden: ["storage"],
      modules: FIXTURE_MODULES,
    });
    assert.deepEqual(problems, [
      'fixture.json [allows]: allows module "ghost", which has no folder under modules/',
      'fixture.json [allows]: allows module "waitlist", which the case expects or the golden base holds',
      'fixture.json [allows]: allows module "storage", which the case expects or the golden base holds',
    ]);
  });

  it("does not count an allowed module as covered", () => {
    const problems = coverageProblems({
      cases: [fixtureCase({ allowed: ["storage", "storage-memory"] })],
      golden: [],
      modules: FIXTURE_MODULES,
    });
    assert.deepEqual(problems, [
      "modules/storage: no case in scripts/agent-bench/cases/ expects it",
      "modules/storage-memory: no case in scripts/agent-bench/cases/ expects it",
    ]);
  });

  it("reports a secret outside the case's env keys, the provider key as a secret and an empty value", () => {
    const problems = coverageProblems({
      cases: [
        ...FIXTURE_CASES,
        fixtureCase({
          env: ["STORAGE_PROVIDER"],
          id: "secret-keys",
          modules: ["storage", "storage-memory"],
          need: "Keep small files in memory.",
          provider: { key: "STORAGE_PROVIDER", value: "memory" },
          secrets: { OTHER_KEY: "x", STORAGE_PROVIDER: "memory" },
        }),
        fixtureCase({ id: "empty-secret", secrets: { KEY: "" } }),
      ],
      golden: [],
      modules: FIXTURE_MODULES,
    });
    assert.deepEqual(problems, [
      'fixture.json [secret-keys]: secret "OTHER_KEY" is not one of the case\'s env keys other than the provider key',
      'fixture.json [secret-keys]: secret "STORAGE_PROVIDER" is not one of the case\'s env keys other than the provider key',
      'fixture.json [empty-secret]: "secrets" must map env keys to non-empty placeholder values',
    ]);
  });

  it("reports a need that names an expected module", () => {
    const problems = coverageProblems({
      cases: [
        ...FIXTURE_CASES,
        fixtureCase({
          id: "says-it",
          need: "Add a Waitlist to the landing page.",
        }),
      ],
      golden: [],
      modules: FIXTURE_MODULES,
    });
    assert.deepEqual(problems, [
      'fixture.json [says-it]: the need names its expected module "waitlist"',
    ]);
  });

  it("reports a duplicate id and a malformed case", () => {
    const problems = coverageProblems({
      cases: [
        ...FIXTURE_CASES,
        fixtureCase({ id: "early-list" }),
        fixtureCase({ env: "nope" }),
      ],
      golden: [],
      modules: FIXTURE_MODULES,
    });
    assert.deepEqual(problems, [
      "fixture.json [early-list]: duplicate id, first used in fixture.json",
      'fixture.json [fixture]: "env" must be a list of env keys',
    ]);
  });

  it("reports a missing dependency, a missing provider and an undeclared env key", () => {
    const problems = coverageProblems({
      cases: [
        ...FIXTURE_CASES,
        fixtureCase({ id: "no-core", modules: ["storage-memory"] }),
        fixtureCase({ id: "no-provider", modules: ["storage"] }),
        fixtureCase({ env: ["SECRET"], id: "bad-env" }),
      ],
      golden: [],
      modules: FIXTURE_MODULES,
    });
    assert.deepEqual(problems, [
      'fixture.json [no-core]: "storage-memory" depends on "storage", which the case omits',
      'fixture.json [no-provider]: "storage" takes a provider, and the case names none',
      'fixture.json [bad-env]: env key "SECRET" is declared by none of the case\'s modules',
    ]);
  });

  it("lets a dependency the golden base holds stay out of the case", () => {
    const problems = coverageProblems({
      cases: [
        ...FIXTURE_CASES,
        fixtureCase({ id: "only-provider", modules: ["storage-memory"] }),
      ],
      golden: ["storage", "waitlist"],
      modules: FIXTURE_MODULES,
    });
    assert.deepEqual(problems, []);
  });

  it("reports a probe whose text the need does not say", () => {
    const problems = coverageProblems({
      cases: [
        ...FIXTURE_CASES,
        fixtureCase({
          id: "silent",
          probe: { expect: "list ok", run: "curl -s $API_URL" },
        }),
      ],
      golden: [],
      modules: FIXTURE_MODULES,
    });
    assert.deepEqual(problems, [
      'fixture.json [silent]: the need does not say the probe\'s text "list ok"',
    ]);
  });
});

describe("namesModule", () => {
  it("matches a whole word in any case, with hyphen variants and a plural", () => {
    assert.equal(namesModule("Send an EMAIL", "email"), true);
    assert.equal(namesModule("take payments", "payment"), true);
    assert.equal(namesModule("create API keys", "api-keys"), true);
    assert.equal(namesModule("use the ai_sdk", "ai-sdk"), true);
    assert.equal(namesModule("route it through Queues", "queue"), true);
  });

  it("ignores the name inside a longer word", () => {
    assert.equal(namesModule("Answer with OpenAI", "ai"), false);
    assert.equal(namesModule("the BulkSMSDhaka gateway", "sms"), false);
    assert.equal(namesModule("a happy user", "app"), false);
  });
});

describe("isSelectionOnly", () => {
  it("is true only when the golden base holds every expected module", () => {
    const base = { env: [], id: "x", need: "n" };
    assert.equal(
      isSelectionOnly({ ...base, modules: ["auth"] }, MVP_MODULES),
      true
    );
    assert.equal(
      isSelectionOnly({ ...base, modules: ["auth", "teams"] }, MVP_MODULES),
      false
    );
  });
});

describe("loadCases", () => {
  const dir = mkdtempSync(join(tmpdir(), "agent-bench-cases-"));
  after(() => {
    rmSync(dir, { force: true, recursive: true });
  });

  it("throws on a fixture repo with a module folder that no case expects", () => {
    mkdirSync(join(dir, "scripts", "agent-bench", "cases"), {
      recursive: true,
    });
    writeFileSync(
      join(dir, "scripts", "agent-bench", "cases", "waitlist.json"),
      JSON.stringify([
        {
          env: [],
          id: "early",
          modules: ["waitlist"],
          need: "Collect sign-ups.",
        },
      ])
    );
    for (const name of ["waitlist", "teams"]) {
      mkdirSync(join(dir, "modules", name), { recursive: true });
      writeFileSync(
        join(dir, "modules", name, "registry-item.json"),
        JSON.stringify({ name })
      );
    }
    writeFileSync(join(dir, "modules", "README.md"), "not a module\n");
    assert.deepEqual(moduleFolders(dir), ["teams", "waitlist"]);
    assert.throws(() => loadCases(dir, []), /modules\/teams: no case/);
  });
});
