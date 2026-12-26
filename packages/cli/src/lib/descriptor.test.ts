import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readDescriptor } from "./descriptor.js";
import { checkTarget, resolveDoctorTarget } from "./doctor.js";
import { RefusalError } from "./exit.js";
import { loadModuleFolder } from "./registry.js";

// `add` and `doctor` read a descriptor through one `readDescriptor`, so a retired table
// patch kind gets one verdict at the running CLI's own ref: refused. Only a read at an
// older release ref drops it (plan 0117).

const PLUGIN_ARRAY = {
  call: "widget",
  exportName: "auth",
  file: "packages/auth/src/auth.ts",
  import: { from: "@repo/widget", name: "widget" },
  kind: "plugin-array",
};

function widget(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    description: "A widget.",
    name: "widget",
    patches: [PLUGIN_ARRAY],
    type: "saasaloy:feature",
    ...extra,
  };
}

const RETIRED = fileURLToPath(
  new URL("../../test/fixtures/registry-retired-kind/widget", import.meta.url)
);

describe(readDescriptor, () => {
  it("refuses a plugin-array patch at the current ref and names what replaced it", async () => {
    const read = await readDescriptor(widget(), { module: "widget" });

    expect(read.item).toBeUndefined();
    expect(read.errors).toStrictEqual([
      '/patches/0/kind: "plugin-array" is a retired patch kind — write it as an `entries` row into a "calls" table, the shape that replaced it (plan 0116)',
    ]);
    expect(read.retiredKinds).toStrictEqual(["plugin-array"]);
  });

  it("drops the plugin-array patch at an old ref and returns the item", async () => {
    const raw = widget();
    const read = await readDescriptor(raw, {
      atOldRef: true,
      module: "widget",
    });

    expect(read.errors).toBeUndefined();
    expect(read.item?.patches).toStrictEqual([]);
    expect(raw.patches).toStrictEqual([PLUGIN_ARRAY]);
  });

  it("names each retired kind with its own table shape", async () => {
    const read = await readDescriptor(
      widget({
        patches: [
          { ...PLUGIN_ARRAY, kind: "chained-route" },
          {
            file: "package.json",
            kind: "package-json-script",
            name: "x",
            value: "y",
          },
          { ...PLUGIN_ARRAY, kind: "nav-entry" },
        ],
      }),
      { module: "widget" }
    );

    expect(read.retiredKinds).toStrictEqual(["chained-route", "nav-entry"]);
    expect(read.errors?.[0]).toMatch(/^\/patches\/0\/kind: .*"routes" table/);
    expect(read.errors?.[1]).toMatch(/^\/patches\/2\/kind: .*"nav" table/);
  });

  it("refuses a name that does not match the folder", async () => {
    const read = await readDescriptor(widget({ patches: [] }), {
      module: "gadget",
    });

    expect(read.errors).toStrictEqual([
      '/name: declares name "widget" — the folder and the descriptor name must match',
    ]);
    expect(read.retiredKinds).toStrictEqual([]);
  });

  it("returns a valid descriptor as its item", async () => {
    const read = await readDescriptor(widget({ patches: [] }), {
      module: "widget",
    });

    expect(read.errors).toBeUndefined();
    expect(read.item?.name).toBe("widget");
  });
});

describe("a retired table patch kind in a registry at the current ref", () => {
  it("add's read refuses it, naming the module, the kind, its replacement and doctor", async () => {
    const load = loadModuleFolder(RETIRED, "widget");

    await expect(load).rejects.toThrow(RefusalError);

    const message = await load.then(
      () => "",
      (error: unknown) => (error as Error).message
    );

    expect(message).toContain('Module "widget"');
    expect(message).toContain('"plugin-array"');
    expect(message).toContain('`entries` row into a "calls" table');
    expect(message).toContain("`saasaloy doctor`");
  });

  it("add's read at an old ref loads it with the patch dropped", async () => {
    const { item } = await loadModuleFolder(RETIRED, "widget", undefined, {
      atOldRef: true,
    });

    expect(item.patches).toStrictEqual([]);
  });

  it("doctor reports it as a finding at the patch's kind", async () => {
    const [report] = await checkTarget(await resolveDoctorTarget(RETIRED));

    expect(report?.findings).toStrictEqual([
      {
        message:
          '"plugin-array" is a retired patch kind — write it as an `entries` row into a "calls" table, the shape that replaced it (plan 0116)',
        module: "widget",
        where: "/patches/0/kind",
      },
    ]);
  });
});
