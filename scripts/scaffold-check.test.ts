// Tests for `scripts/scaffold-check.ts` (issue #347), the `scaffold` job in ci.yml. The
// script itself builds the CLI, scaffolds a project and runs its `pnpm check`, which is
// minutes of work and not a unit test. What is worth pinning here is the module set it
// adds: the widest common build, a product with an entity and the agent set.
//
// Since plan 0123 the build has no fixed module set: it installs the modules the owner
// approves. So this set no longer mirrors a sentence in the `saasaloy-build` skill. It
// stays a CI choice that this test checks against the descriptors.
//
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { ModuleEntry } from "./release-smoke.ts";
import {
  DEFAULT_MODULES,
  MVP_MODULES,
  StepError,
  databaseBranch,
  dbSetupArgs,
  hasTables,
  parseArgs,
  plannedProjects,
  withDependencies,
} from "./scaffold-check.ts";

/** The two `scale` modules the build adds for `agent`'s key sign-in (plan 0110). */
const AGENT_KEY_MODULES = ["api-keys", "api-keys-user"] as const;

const ROOT = fileURLToPath(new URL("..", import.meta.url));
function descriptor(name: string): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(ROOT, "modules", name, "registry-item.json"), "utf-8")
  ) as Record<string, unknown>;
}

describe("MVP_MODULES", () => {
  it("adds agent with its key modules, which stay scale modules (plan 0110)", () => {
    const names = new Set<string>(MVP_MODULES);
    for (const name of ["agent", ...AGENT_KEY_MODULES]) {
      assert.ok(names.has(name), `${name} is not in MVP_MODULES`);
    }
    for (const name of AGENT_KEY_MODULES) {
      assert.equal(descriptor(name).stage, "scale", `${name} is not scale`);
    }
  });

  it("holds only Validate and MVP stage modules that need no account, and the key modules", () => {
    for (const name of MVP_MODULES) {
      const item = descriptor(name);
      assert.ok(
        item.stage === "validate" ||
          item.stage === "mvp" ||
          (AGENT_KEY_MODULES as readonly string[]).includes(name),
        `${name} is a ${String(item.stage)} module`
      );
      assert.deepEqual(item.needs ?? [], [], `${name} needs an account`);
    }
  });

  it("picks the Postgres driver", () => {
    const names = new Set<string>(MVP_MODULES);
    assert.ok(names.has("database-postgres"));
  });
});

describe("dbSetupArgs", () => {
  it("starts the Docker backend when SCAFFOLD_DATABASE_SERVER is unset or empty", () => {
    assert.deepEqual(dbSetupArgs(), []);
    assert.deepEqual(dbSetupArgs(""), []);
  });

  it("passes --server when SCAFFOLD_DATABASE_SERVER names a server", () => {
    assert.deepEqual(
      dbSetupArgs("postgres://postgres:postgres@127.0.0.1:5432/postgres"),
      ["--server"]
    );
  });
});

describe("databaseBranch", () => {
  it("names another branch, and so another database, on each run", () => {
    assert.match(databaseBranch(), /^scaffold-[0-9a-f]{8}$/);
    assert.notEqual(databaseBranch(), databaseBranch());
  });
});

describe("hasTables", () => {
  it("is true only once a module adds a schema file", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "saasaloy-scaffold-check-"));
    t.after(() => {
      rmSync(dir, { recursive: true, force: true });
    });
    assert.equal(hasTables(dir), false);
    const schema = join(dir, "packages/db/src/schema");
    mkdirSync(schema, { recursive: true });
    writeFileSync(join(schema, ".gitkeep"), "");
    assert.equal(hasTables(dir), false);
    writeFileSync(join(schema, "users.ts"), "");
    assert.equal(hasTables(dir), true);
  });
});

const DEFAULTS = {
  all: false,
  keep: false,
  list: false,
  modules: undefined,
  project: undefined,
  unknown: [],
};

describe("parseArgs", () => {
  it("defaults to deleting the scaffold after a green run", () => {
    assert.deepEqual(parseArgs([]), DEFAULTS);
  });

  it("accepts --keep", () => {
    assert.deepEqual(parseArgs(["--keep"]), { ...DEFAULTS, keep: true });
  });

  it("reports an unknown flag", () => {
    assert.deepEqual(parseArgs(["--kep"]), { ...DEFAULTS, unknown: ["--kep"] });
  });

  it("reads --all, --list, --project and a --modules list", () => {
    assert.deepEqual(
      parseArgs(["--all", "--list", "--project=full", "--modules=ai, kv,"]),
      {
        ...DEFAULTS,
        all: true,
        list: true,
        modules: ["ai", "kv"],
        project: "full",
      }
    );
  });

  it("reports a --project with no name", () => {
    assert.deepEqual(parseArgs(["--project="]), {
      ...DEFAULTS,
      unknown: ["--project="],
    });
  });
});

const free = (name: string, more: Partial<ModuleEntry> = {}): ModuleEntry => ({
  conflictsWith: [],
  name,
  ...more,
});

describe("withDependencies", () => {
  const registry = [
    free("api"),
    free("auth", { dependsOn: ["api", "database"] }),
    free("database", { requiresOneOf: ["database-postgres"] }),
    free("database-postgres"),
    free("kv"),
  ];

  it("adds what the named modules depend on and the first answer to a requiresOneOf", () => {
    assert.deepEqual(
      withDependencies(registry, ["auth"]).map((entry) => entry.name),
      ["api", "auth", "database", "database-postgres"]
    );
  });

  it("refuses a module the registry does not hold", () => {
    assert.throws(() => withDependencies(registry, ["nope"]), StepError);
  });
});

describe("plannedProjects", () => {
  const registry = [
    free("api"),
    free("a", { conflictsWith: ["b"] }),
    free("b", { conflictsWith: ["a"] }),
  ];
  const none = { all: false, modules: undefined, project: undefined };

  it("plans the one MVP project by default", () => {
    assert.deepEqual(plannedProjects(registry, none), [
      { modules: [...DEFAULT_MODULES], name: "mvp" },
    ]);
  });

  it("checks `ci` by default, and keeps it out of the benchmark's MVP set", () => {
    assert.deepEqual(
      DEFAULT_MODULES.filter(
        (name) => !(MVP_MODULES as readonly string[]).includes(name)
      ),
      ["ci"]
    );
  });

  it("puts conflicting modules in separate projects under --all", () => {
    assert.deepEqual(
      plannedProjects(registry, { ...none, all: true }).map((p) => p.name),
      ["full-a", "full-b"]
    );
  });

  it("cuts the plan to the --project named, and refuses a name it did not plan", () => {
    assert.deepEqual(
      plannedProjects(registry, { ...none, all: true, project: "full-b" }),
      [{ modules: ["b", "api"], name: "full-b" }]
    );
    assert.throws(
      () => plannedProjects(registry, { ...none, all: true, project: "x" }),
      StepError
    );
  });
});
