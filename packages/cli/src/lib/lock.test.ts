import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RefusalError } from "./exit.js";
import { emptyLock, loadLock, saveLock, upsertLock } from "./lock.js";
import type { LoadedModule, ModuleProvenance } from "./registry.js";
import type { Graph } from "./resolve.js";
import { validateLock } from "./schema.js";

const PROVENANCE: ModuleProvenance = {
  source: "mimukit/saasaloy",
  ref: "main",
  resolved: "9f3a1c2b7e5d4808a1f6c9b2e0d7a4c3f5b8e1d0",
};

function mod(
  name: string,
  dependsOn?: string[],
  conflictsWith?: string[]
): LoadedModule {
  return {
    dir: `/tmp/${name}`,
    item: { name, type: "saasaloy:feature", dependsOn, conflictsWith },
  };
}

const ALL = ["database", "api", "hello-widget"];

function graph(): Graph {
  return {
    order: ALL,
    modules: new Map([
      ["database", mod("database")],
      ["api", mod("api", ["database"])],
      ["hello-widget", mod("hello-widget", ["api", "database"])],
    ]),
  };
}

describe(upsertLock, () => {
  it("records each installed module under one source's provenance", () => {
    const lock = emptyLock();
    upsertLock(lock, PROVENANCE, ALL, graph());

    expect(Object.keys(lock.modules).toSorted()).toStrictEqual([
      "api",
      "database",
      "hello-widget",
    ]);
    expect(lock.modules["hello-widget"]).toStrictEqual({
      ...PROVENANCE,
      dependsOn: ["api", "database"],
    });
  });

  it("records only the modules that were installed, not the whole graph", () => {
    const lock = emptyLock();
    upsertLock(lock, PROVENANCE, ["hello-widget"], graph());

    expect(Object.keys(lock.modules)).toStrictEqual(["hello-widget"]);
  });

  it("leaves an already-installed dependency's prior SHA untouched", () => {
    const lock = emptyLock();
    // database was installed earlier at an older SHA.
    const older: ModuleProvenance = {
      source: "mimukit/saasaloy",
      ref: "main",
      resolved: "b".repeat(40),
    };
    upsertLock(lock, older, ["database"], graph());
    // Now hello-widget is installed at a newer SHA; database is skipped, not re-fetched.
    upsertLock(lock, PROVENANCE, ["hello-widget"], graph());

    expect(lock.modules.database?.resolved).toBe("b".repeat(40));
    expect(lock.modules["hello-widget"]?.resolved).toBe(PROVENANCE.resolved);
  });

  it("omits dependsOn for a module that declares none", () => {
    const lock = emptyLock();
    upsertLock(lock, PROVENANCE, ALL, graph());

    expect(lock.modules.database).toStrictEqual(PROVENANCE);
    expect(lock.modules.database).not.toHaveProperty("dependsOn");
  });

  it("records conflictsWith so `add` can read it back after the descriptor is gone", () => {
    const lock = emptyLock();
    const withConflict: Graph = {
      order: ["database-pg"],
      modules: new Map([
        ["database-pg", mod("database-pg", undefined, ["database-lite"])],
      ]),
    };
    upsertLock(lock, PROVENANCE, ["database-pg"], withConflict);

    expect(lock.modules["database-pg"]).toStrictEqual({
      ...PROVENANCE,
      conflictsWith: ["database-lite"],
    });
  });

  it("records requiresOneOf so `doctor` can check it after the descriptor is gone (#229)", async () => {
    const lock = emptyLock();
    const core: LoadedModule = {
      dir: "/tmp/database",
      item: {
        name: "database",
        type: "saasaloy:capability",
        requiresOneOf: ["database-lite", "database-postgres"],
      },
    };
    upsertLock(lock, PROVENANCE, ["database"], {
      order: ["database"],
      modules: new Map([["database", core]]),
    });

    expect(lock.modules.database).toStrictEqual({
      ...PROVENANCE,
      requiresOneOf: ["database-lite", "database-postgres"],
    });
    await expect(validateLock(lock)).resolves.toMatchObject({ valid: true });
  });

  it("omits conflictsWith for a module that declares none", () => {
    const lock = emptyLock();
    upsertLock(lock, PROVENANCE, ALL, graph());

    expect(lock.modules.api).not.toHaveProperty("conflictsWith");
  });

  it("overwrites a prior entry on re-resolution", () => {
    const lock = emptyLock();
    upsertLock(lock, PROVENANCE, ALL, graph());
    const next: ModuleProvenance = {
      source: "mimukit/saasaloy",
      ref: "main",
      resolved: "a".repeat(40),
    };
    upsertLock(lock, next, ALL, graph());

    expect(lock.modules.api?.resolved).toBe("a".repeat(40));
  });
});

describe("lockfile shape", () => {
  it("produces a document that validates against the schema", async () => {
    const lock = emptyLock();
    upsertLock(lock, PROVENANCE, ALL, graph());
    const result = await validateLock(lock);

    expect(result.errors).toStrictEqual([]);
    expect(result.valid).toBeTruthy();
  });

  it("validates an entry carrying conflictsWith, at lockfileVersion 1", async () => {
    const lock = emptyLock();
    lock.modules["database-pg"] = {
      ...PROVENANCE,
      conflictsWith: ["database-lite"],
    };
    const result = await validateLock(lock);

    expect(result.errors).toStrictEqual([]);
    expect(result.valid).toBeTruthy();
    expect(lock.lockfileVersion).toBe(1);
  });
});

describe("lockfile shape — the base record (#120)", () => {
  it("validates a lock carrying a base record", async () => {
    const lock = {
      ...emptyLock(),
      base: { name: "web", cliVersion: "0.0.0", templateHash: "f".repeat(64) },
    };

    await expect(validateLock(lock)).resolves.toMatchObject({ valid: true });
  });

  it("refuses a base record whose templateHash is not a digest", async () => {
    const lock = {
      ...emptyLock(),
      base: { name: "web", cliVersion: "0.0.0", templateHash: "nope" },
    };

    await expect(validateLock(lock)).resolves.toMatchObject({ valid: false });
  });

  it("still validates a lock with no base record, so every existing lock stays valid", async () => {
    await expect(validateLock(emptyLock())).resolves.toMatchObject({
      valid: true,
    });
  });
});

describe("loadLock / saveLock", () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "saasaloy-lock-"));
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("returns an empty lock when the file is missing", async () => {
    expect((await loadLock(root)).modules).toStrictEqual({});
  });

  it("round-trips a base record through disk (#120)", async () => {
    const lock = {
      ...emptyLock(),
      base: { name: "web", cliVersion: "0.0.0", templateHash: "f".repeat(64) },
    };

    await saveLock(root, lock);

    expect((await loadLock(root)).base).toStrictEqual(lock.base);
  });

  it("round-trips through disk", async () => {
    const lock = emptyLock();
    upsertLock(lock, PROVENANCE, ALL, graph());
    await saveLock(root, lock);
    const reloaded = await loadLock(root);

    expect(reloaded.lockfileVersion).toBe(1);
    expect(reloaded.modules).toStrictEqual(lock.modules);
  });
});

// #98 Phase 5. `loadLock` used to trust whatever JSON it found: a hand-edited or
// half-written lock reached the engines as a typed object that lied about its shape.
describe("loadLock — validation on load", () => {
  let bad: string;

  beforeAll(async () => {
    bad = await mkdtemp(join(tmpdir(), "saasaloy-lock-bad-"));
  });

  afterAll(async () => {
    await rm(bad, { recursive: true, force: true });
  });

  // A half-written file parses as nothing at all. Left to `JSON.parse`, the SyntaxError
  // reaches `exitCodeFor` as a plain failure (1) and never names the file.
  it("refuses a lock that isn't valid JSON, as a refusal", async () => {
    await writeFile(join(bad, "saasaloy-lock.json"), '{"modules": {', "utf-8");

    await expect(loadLock(bad)).rejects.toThrow(RefusalError);
    await expect(loadLock(bad)).rejects.toThrow(
      /saasaloy-lock\.json is invalid/
    );
  });

  it("refuses a lock entry missing its resolved SHA, naming the property", async () => {
    await writeFile(
      join(bad, "saasaloy-lock.json"),
      JSON.stringify({
        lockfileVersion: 1,
        modules: { email: { source: "mimukit/saasaloy", ref: "main" } },
      }),
      "utf-8"
    );

    await expect(loadLock(bad)).rejects.toThrow(/"resolved"/);
  });

  it("refuses a lock at an unknown lockfileVersion", async () => {
    await writeFile(
      join(bad, "saasaloy-lock.json"),
      JSON.stringify({ lockfileVersion: 99, modules: {} }),
      "utf-8"
    );

    await expect(loadLock(bad)).rejects.toThrow(
      /saasaloy-lock\.json is invalid/
    );
  });

  it("still loads a valid lock", async () => {
    await writeFile(
      join(bad, "saasaloy-lock.json"),
      JSON.stringify({
        lockfileVersion: 1,
        modules: { email: { ...PROVENANCE, conflictsWith: ["email-ses"] } },
      }),
      "utf-8"
    );
    const lock = await loadLock(bad);

    expect(lock.modules.email?.conflictsWith).toStrictEqual(["email-ses"]);
  });

  it("validates a base record carrying adoptedAt (#298)", async () => {
    const lock = {
      ...emptyLock(),
      base: {
        name: "web",
        cliVersion: "0.8.0",
        templateHash: "a".repeat(64),
        adoptedAt: "0.8.0",
      },
    };
    const result = await validateLock(lock);

    expect(result.errors).toStrictEqual([]);
  });

  it("refuses an empty adoptedAt (#298)", async () => {
    const lock = {
      ...emptyLock(),
      base: {
        name: "web",
        cliVersion: "0.8.0",
        templateHash: "a".repeat(64),
        adoptedAt: "",
      },
    };

    expect((await validateLock(lock)).valid).toBeFalsy();
  });
});
