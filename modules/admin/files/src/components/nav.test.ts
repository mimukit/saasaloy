// Tests for ./nav.ts against every module's `admin.nav` rows. This file is NOT in the
// descriptor's `scaffolds[].files` list, so `add admin` never copies it into a project; it
// lives here because only this repo holds every module's registry-item.json. Run it with
// `pnpm test:modules`.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { NAV_AREAS, NAV_GROUPS, withRows } from "./nav.ts";

const TABLE = "admin.nav";
const modules = join(import.meta.dirname, "../../../..");

interface Entry {
  readonly table?: string;
  readonly area?: string;
  readonly group?: string;
  readonly order?: number;
  readonly entry?: { readonly to: string; readonly label: string };
}

/** The CLI's row order for a generated table: by `order` (1000 when unset), then module. */
const UNSET_ORDER = 1000;

/** Every `admin.nav` row any module's descriptor declares, gated or not, in CLI order. */
const rows = readdirSync(modules)
  .flatMap((name) => {
    let descriptor: { entries?: readonly Entry[] };
    try {
      descriptor = JSON.parse(
        readFileSync(join(modules, name, "registry-item.json"), "utf-8")
      );
    } catch {
      return [];
    }
    return (descriptor.entries ?? [])
      .filter((entry) => entry.table === TABLE)
      .map((entry) => ({
        module: name,
        order: entry.order ?? UNSET_ORDER,
        area: entry.area ?? "",
        group: entry.group ?? "",
        to: entry.entry?.to ?? "",
        label: entry.entry?.label ?? "",
      }));
  })
  .toSorted(
    (left, right) =>
      left.order - right.order ||
      (left.module < right.module ? -1 : left.module > right.module ? 1 : 0)
  );

const labels: readonly string[] = NAV_GROUPS;

function itemsOf(areas: typeof NAV_AREAS) {
  return areas.flatMap((area) =>
    area.groups.flatMap((group) => group.items.map((item) => item.label))
  );
}

describe("NAV_GROUPS", () => {
  it("names the group of every module's admin.nav row", () => {
    assert.ok(rows.length > 0);
    for (const row of rows) {
      assert.ok(
        labels.includes(row.group),
        `${row.module} puts ${row.to} in the group "${row.group}", which NAV_GROUPS does not list`
      );
    }
  });

  it("orders the shipped groups and ends the last one with Settings", () => {
    for (const area of NAV_AREAS) {
      const order = area.groups.map((group) => labels.indexOf(group.label));
      assert.ok(!order.includes(-1));
      assert.deepEqual(
        order,
        order.toSorted((a, b) => a - b)
      );
      assert.equal(area.groups.at(-1)?.items.at(-1)?.label, "Settings");
    }
  });
});

describe("withRows", () => {
  it("keeps the group order and Settings last with every module's rows", () => {
    const merged = withRows(NAV_AREAS, rows);
    for (const area of merged) {
      assert.deepEqual(
        area.groups.map((group) => group.label),
        NAV_GROUPS.filter((label) =>
          area.groups.some((group) => group.label === label)
        )
      );
      assert.equal(area.groups.at(-1)?.items.at(-1)?.label, "Settings");
    }
    assert.equal(
      itemsOf(merged).length,
      itemsOf(NAV_AREAS).length + rows.length
    );
  });

  it("lists People as Users, Teams, Login codes with every module's rows", () => {
    const merged = withRows(NAV_AREAS, rows);
    const people = merged
      .flatMap((area) => area.groups)
      .find((group) => group.label === "People");
    assert.deepEqual(
      people?.items.map((item) => item.label),
      ["Users", "Teams", "Login codes"]
    );
  });

  it("keeps Settings last when a row joins its group", () => {
    const last = NAV_GROUPS.at(-1) ?? "";
    const merged = withRows(NAV_AREAS, [
      { area: "/", group: last, to: "/audit", label: "Audit" },
    ]);
    assert.deepEqual(itemsOf(merged).slice(-2), ["Audit", "Settings"]);
  });

  it("throws on a row whose group NAV_GROUPS does not list", () => {
    assert.throws(
      () =>
        withRows(NAV_AREAS, [
          { area: "/", group: "Manage", to: "/teams", label: "Teams" },
        ]),
      /NAV_GROUPS has no such group/
    );
  });
});
