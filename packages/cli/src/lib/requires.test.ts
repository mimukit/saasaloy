import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { detectConflicts } from "./conflicts.js";
import { emptyLock, upsertLock } from "./lock.js";
import type { LoadedModule, ModuleProvenance } from "./registry.js";
import type { Graph } from "./resolve.js";
import {
  detectMissingRequirements,
  formatMissingRequirements,
  formatSingleOption,
  settleRequirements,
  singleOptions,
} from "./requires.js";
import type { MissingRequirement } from "./requires.js";
import { validateRegistryItem } from "./schema.js";
import type { RegistryItem, SaasaloyConfig } from "./schema.js";

interface ModSpec {
  dependsOn?: string[];
  requiresOneOf?: string[];
}

function mod(name: string, spec: ModSpec = {}): LoadedModule {
  return {
    dir: `/tmp/${name}`,
    item: { name, type: "saasaloy:capability", ...spec },
  };
}

/** A graph whose `order` is its keys in the order given. */
function graph(...modules: LoadedModule[]): Graph {
  return {
    order: modules.map((m) => m.item.name),
    modules: new Map(modules.map((m) => [m.item.name, m])),
  };
}

function config(...installed: string[]): SaasaloyConfig {
  return { aliases: {}, installed };
}

const DRIVERS = ["database-lite", "database-postgres"];

describe("detectMissingRequirements — what counts as satisfied", () => {
  it("flags a module whose choice is neither in the graph nor installed", () => {
    const missing = detectMissingRequirements({
      config: config(),
      graph: graph(mod("database", { requiresOneOf: DRIVERS })),
    });

    expect(missing).toStrictEqual([
      { declaredBy: "database", options: DRIVERS },
    ]);
  });

  it("is satisfied by an option arriving in the same graph", () => {
    const missing = detectMissingRequirements({
      config: config(),
      graph: graph(
        mod("database", { requiresOneOf: DRIVERS }),
        mod("database-lite", { dependsOn: ["database"] })
      ),
    });

    expect(missing).toStrictEqual([]);
  });

  it("is satisfied by an option that is already installed", () => {
    const missing = detectMissingRequirements({
      config: config("database-postgres"),
      graph: graph(mod("database", { requiresOneOf: DRIVERS })),
    });

    expect(missing).toStrictEqual([]);
  });

  it("stays silent for a module that declares nothing", () => {
    const missing = detectMissingRequirements({
      config: config(),
      graph: graph(mod("api"), mod("validators")),
    });

    expect(missing).toStrictEqual([]);
  });

  it("treats an empty list as no requirement, so a typo cannot block every add", () => {
    const missing = detectMissingRequirements({
      config: config(),
      graph: graph(mod("database", { requiresOneOf: [] })),
    });

    expect(missing).toStrictEqual([]);
  });

  it("reports in topological order, one entry per declaring module", () => {
    const missing = detectMissingRequirements({
      config: config(),
      graph: graph(
        mod("api", { requiresOneOf: ["api-node"] }),
        mod("database", { requiresOneOf: DRIVERS })
      ),
    });

    expect(missing.map((m) => m.declaredBy)).toStrictEqual(["api", "database"]);
  });
});

describe("formatMissingRequirements — the refusal text", () => {
  it("names the requested module when it is the one that declared the choice", () => {
    const message = formatMissingRequirements(
      [{ declaredBy: "database", options: DRIVERS }],
      "database"
    );

    expect(message).toContain("Cannot add database");
    expect(message).toContain("database needs one of");
    expect(message).toContain("database-lite, database-postgres");
    expect(message).toContain("saasaloy add database --with database-lite");
  });

  it("says which requested module dragged in the declaring prerequisite", () => {
    const message = formatMissingRequirements(
      [{ declaredBy: "database", options: DRIVERS }],
      "waitlist"
    );

    expect(message).toContain("Cannot add waitlist");
    expect(message).toContain("database (required by waitlist)");
  });

  it("pluralizes the heading for more than one requirement", () => {
    const message = formatMissingRequirements(
      [
        { declaredBy: "api", options: ["api-node"] },
        { declaredBy: "database", options: DRIVERS },
      ],
      "waitlist"
    );

    expect(message).toContain("unmet requirements");
    expect(message.split("\n")).toHaveLength(3);
  });
});

// Plan 0119: `add` settles a one-option list itself, with one line and no question.
describe("singleOptions — the requirements `add` settles with no question", () => {
  it("returns the one option of a one-option list", () => {
    expect(
      singleOptions([
        { declaredBy: "database", options: ["database-postgres"] },
      ])
    ).toStrictEqual([{ declaredBy: "database", option: "database-postgres" }]);
  });

  it("leaves a list of two or more to the prompt or the refusal", () => {
    expect(
      singleOptions([
        {
          declaredBy: "api-keys",
          options: ["api-keys-organization", "api-keys-user"],
        },
      ])
    ).toStrictEqual([]);
  });

  it("keeps the order given and names a shared option once", () => {
    expect(
      singleOptions([
        { declaredBy: "database", options: ["database-postgres"] },
        { declaredBy: "api-keys", options: DRIVERS },
        { declaredBy: "search", options: ["search-memory"] },
        { declaredBy: "analytics", options: ["database-postgres"] },
      ])
    ).toStrictEqual([
      { declaredBy: "database", option: "database-postgres" },
      { declaredBy: "search", option: "search-memory" },
    ]);
  });

  it("prints the line that names the added module", () => {
    expect(
      formatSingleOption({
        declaredBy: "database",
        option: "database-postgres",
      })
    ).toBe("database needs database-postgres; adding it.");
  });
});

/** An `unmetOf` over a table of `requiresOneOf` lists, keyed by the declaring module. */
function unmetFrom(
  lists: Record<string, string[]>
): (requested: readonly string[]) => Promise<MissingRequirement[]> {
  return async (requested) =>
    Object.entries(lists)
      .filter(
        ([declaredBy, options]) =>
          requested.includes(declaredBy) &&
          !options.some((option) => requested.includes(option))
      )
      .map(([declaredBy, options]) => ({ declaredBy, options }));
}

const neverAsked = async (): Promise<string> => {
  throw new Error("asked with no terminal");
};

const API_KEYS = ["api-keys-organization", "api-keys-user"];

describe("settleRequirements — how `add` meets every requiresOneOf", () => {
  it("takes each --with that answers a choice, including one an earlier --with brings in", async () => {
    const settled = await settleRequirements({
      ask: neverAsked,
      canAsk: false,
      requested: ["api-keys"],
      unmetOf: unmetFrom({
        "api-keys": API_KEYS,
        "api-keys-user": ["store-kv", "store-db"],
      }),
      with: ["store-db", "api-keys-user"],
    });

    expect(settled).toStrictEqual({
      kind: "settled",
      requested: ["api-keys", "api-keys-user", "store-db"],
    });
  });

  it("refuses a --with that answers no unmet requirement", async () => {
    const settled = await settleRequirements({
      ask: neverAsked,
      canAsk: false,
      requested: ["api-keys"],
      unmetOf: unmetFrom({ "api-keys": API_KEYS }),
      with: ["api-keys-user", "email"],
    });

    expect(settled).toStrictEqual({
      kind: "unanswered-with",
      names: ["email"],
    });
  });

  it("adds the one option of each one-option list, round after round, and says so", async () => {
    const said: string[] = [];
    const settled = await settleRequirements({
      ask: neverAsked,
      canAsk: false,
      onSingle: (single) => {
        said.push(formatSingleOption(single));
      },
      requested: ["database"],
      unmetOf: unmetFrom({
        database: ["database-postgres"],
        "database-postgres": ["pg-extensions"],
      }),
      with: [],
    });

    expect(settled).toStrictEqual({
      kind: "settled",
      requested: ["database", "database-postgres", "pg-extensions"],
    });
    expect(said).toStrictEqual([
      "database needs database-postgres; adding it.",
      "database-postgres needs pg-extensions; adding it.",
    ]);
  });

  it("asks once for a choice on a terminal and takes the answer", async () => {
    const asked: MissingRequirement[] = [];
    const settled = await settleRequirements({
      ask: async (requirement) => {
        asked.push(requirement);
        return "api-keys-user";
      },
      canAsk: true,
      requested: ["api-keys"],
      unmetOf: unmetFrom({ "api-keys": API_KEYS }),
      with: [],
    });

    expect(asked).toStrictEqual([
      { declaredBy: "api-keys", options: API_KEYS },
    ]);
    expect(settled).toStrictEqual({
      kind: "settled",
      requested: ["api-keys", "api-keys-user"],
    });
  });

  it("stops when the user cancels the prompt", async () => {
    const settled = await settleRequirements({
      // oxlint-disable-next-line unicorn/no-useless-undefined -- `undefined` is how `ask` reports a cancel
      ask: async () => undefined,
      canAsk: true,
      requested: ["api-keys"],
      unmetOf: unmetFrom({ "api-keys": API_KEYS }),
      with: [],
    });

    expect(settled).toStrictEqual({ kind: "cancelled" });
  });

  // `add` passes `canAsk: false` for each of these (ADR 0046): no case may pick.
  it.each(["no terminal", "--yes", "--json"])(
    "refuses a choice under %s, names --with, and still adds a one-option list",
    async () => {
      const said: string[] = [];
      const settled = await settleRequirements({
        ask: neverAsked,
        canAsk: false,
        onSingle: (single) => {
          said.push(single.option);
        },
        requested: ["api-keys", "database"],
        unmetOf: unmetFrom({
          "api-keys": API_KEYS,
          database: ["database-postgres"],
        }),
        with: [],
      });

      expect(settled).toStrictEqual({
        kind: "unmet",
        unmet: [{ declaredBy: "api-keys", options: API_KEYS }],
      });
      expect(said).toStrictEqual(["database-postgres"]);

      const unmet = settled.kind === "unmet" ? settled.unmet : [];

      expect(formatMissingRequirements(unmet, "api-keys")).toContain(
        "Re-run as `saasaloy add api-keys --with api-keys-organization`"
      );
    }
  );
});

const item = (requiresOneOf: unknown) => ({
  name: "database",
  type: "saasaloy:capability",
  requiresOneOf,
});

describe("registry-item schema — requiresOneOf", () => {
  it("accepts a list of module names", async () => {
    const result = await validateRegistryItem(item(DRIVERS));

    expect(result.errors).toStrictEqual([]);
    expect(result.valid).toBeTruthy();
  });

  it("accepts a descriptor that omits the field", async () => {
    const result = await validateRegistryItem({
      name: "database",
      type: "saasaloy:capability",
    });

    expect(result.errors).toStrictEqual([]);
    expect(result.valid).toBeTruthy();
  });

  it("rejects a name that isn't a module name", async () => {
    expect(
      (await validateRegistryItem(item(["Database-Lite"]))).valid
    ).toBeFalsy();
    expect((await validateRegistryItem(item(["../etc"]))).valid).toBeFalsy();
  });

  it("rejects a repeated name", async () => {
    const result = await validateRegistryItem(
      item(["database-lite", "database-lite"])
    );

    expect(result.valid).toBeFalsy();
  });

  it("accepts a single-option list — database names its one driver", async () => {
    const result = await validateRegistryItem(item(["database-postgres"]));

    expect(result.errors).toStrictEqual([]);
    expect(result.valid).toBeTruthy();
  });

  it("rejects an empty list", async () => {
    const result = await validateRegistryItem(item([]));

    expect(result.valid).toBeFalsy();
  });

  it("rejects a string in place of the list", async () => {
    const result = await validateRegistryItem(item("database-lite"));

    expect(result.valid).toBeFalsy();
  });
});

// The first-party wiring these two fields exist for (#98, ADR 0026's amendment). The
// descriptors are read off disk rather than restated here, so an edit that unpicks the
// driver split fails a test instead of shipping.

const MODULES_DIR = fileURLToPath(
  new URL("../../../../modules", import.meta.url)
);

async function descriptor(name: string): Promise<RegistryItem> {
  const raw = await readFile(
    `${MODULES_DIR}/${name}/registry-item.json`,
    "utf-8"
  );
  return JSON.parse(raw) as RegistryItem;
}

async function loaded(name: string): Promise<LoadedModule> {
  return { dir: `${MODULES_DIR}/${name}`, item: await descriptor(name) };
}

const PROVENANCE: ModuleProvenance = {
  ref: "main",
  resolved: "9f3a1c2b7e5d4808a1f6c9b2e0d7a4c3f5b8e1d0",
  source: "mimukit/saasaloy",
};

describe("the first-party database driver wiring", () => {
  it("has the core requiring its one driver", async () => {
    expect((await descriptor("database")).requiresOneOf).toStrictEqual([
      "database-postgres",
    ]);
  });

  it("has the driver refusing no module", async () => {
    expect(
      (await descriptor("database-postgres")).conflictsWith
    ).toBeUndefined();
  });

  it("has neither payload pinning a driver — `database` is what guarantees one", async () => {
    // #99 retracted a stopgap that pinned the D1 driver in both payloads. They depend on
    // the `database` capability and let its `requiresOneOf` pick the driver (ADR 0029).
    expect((await descriptor("auth")).dependsOn).toStrictEqual([
      "api",
      "database",
    ]);
    expect((await descriptor("waitlist")).dependsOn).toStrictEqual([
      "api",
      "database",
      "validators",
    ]);
  });

  it("leaves nothing unmet when a driver comes in as a prerequisite", async () => {
    const missing = detectMissingRequirements({
      config: config(),
      graph: graph(
        await loaded("database"),
        await loaded("database-postgres"),
        await loaded("auth")
      ),
    });

    expect(missing).toStrictEqual([]);
  });

  it("leaves `add waitlist` on a clean project with the driver choice unmet", async () => {
    // The acceptance case for #91 phase 3: `waitlist` names the capability, so nothing
    // in its resolved graph satisfies `database`'s `requiresOneOf`. An interactive `add`
    // turns this into the picker; a non-interactive one refuses and names both drivers.
    const missing = detectMissingRequirements({
      config: config(),
      graph: graph(
        await loaded("api"),
        await loaded("database"),
        await loaded("validators"),
        await loaded("waitlist")
      ),
    });

    expect(missing).toStrictEqual([
      { declaredBy: "database", options: ["database-postgres"] },
    ]);

    const message = formatMissingRequirements(missing, "waitlist");

    expect(message).toContain("Cannot add waitlist");
    expect(message).toContain("database (required by waitlist)");
    expect(message).toContain("one of: database-postgres");
  });

  it("lets `add auth` through on a project already running database-postgres", async () => {
    // The #99 acceptance case, read off the real descriptors: `add database-postgres`,
    // then `add auth`. `auth` brings no driver of its own, so nothing collides with the
    // installed one and `database`'s requiresOneOf is already satisfied. Before #91 this
    // pair was refused, because `auth` dragged the D1 driver in and the drivers excluded
    // each other.
    const installed = await loaded("database-postgres");
    const lock = emptyLock();
    upsertLock(lock, PROVENANCE, ["database-postgres"], graph(installed));

    const project = config("api", "database", "database-postgres");
    const incoming = graph(await loaded("auth"));

    expect(
      detectConflicts({ config: project, graph: incoming, lock }).conflicts
    ).toStrictEqual([]);
    expect(
      detectMissingRequirements({ config: project, graph: incoming })
    ).toStrictEqual([]);
  });
});

describe("the first-party ai driver wiring", () => {
  it("has the core requiring its one driver", async () => {
    expect((await descriptor("ai")).requiresOneOf).toStrictEqual(["ai-sdk"]);
  });

  it("leaves nothing unmet when the driver depends back on the core", async () => {
    const missing = detectMissingRequirements({
      config: config(),
      graph: graph(
        await loaded("api"),
        await loaded("ai"),
        await loaded("app"),
        await loaded("ai-sdk")
      ),
    });

    expect(missing).toStrictEqual([]);
  });
});
