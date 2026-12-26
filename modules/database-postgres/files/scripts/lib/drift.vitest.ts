import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { schemaDrift } from "./drift";

// `schemaDrift` over a small package of its own, with the project's real drizzle-kit. It
// needs no database: `generate` and `check` only read files.

const MIGRATION =
  'CREATE TABLE "notes" (\n\t"id" text PRIMARY KEY NOT NULL\n);\n';

const snapshot = {
  _meta: { columns: {}, schemas: {}, tables: {} },
  dialect: "postgresql",
  enums: {},
  id: "11111111-1111-4111-8111-111111111111",
  policies: {},
  prevId: "00000000-0000-0000-0000-000000000000",
  roles: {},
  schemas: {},
  sequences: {},
  tables: {
    "public.notes": {
      checkConstraints: {},
      columns: {
        id: { name: "id", notNull: true, primaryKey: true, type: "text" },
      },
      compositePrimaryKeys: {},
      foreignKeys: {},
      indexes: {},
      isRLSEnabled: false,
      name: "notes",
      policies: {},
      schema: "",
      uniqueConstraints: {},
    },
  },
  version: "7",
  views: {},
};

const journal = {
  dialect: "postgresql",
  entries: [
    { breakpoints: true, idx: 0, tag: "0000_notes", version: "7", when: 1 },
  ],
  version: "7",
};

let dir: string;

function table(columns: string): void {
  writeFileSync(
    join(dir, "src/schema/notes.ts"),
    `import { pgTable, text } from "drizzle-orm/pg-core";
export const notes = pgTable("notes", { ${columns} });
`
  );
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "db-check-test-"));
  mkdirSync(join(dir, "src/schema"), { recursive: true });
  mkdirSync(join(dir, "migrations/meta"), { recursive: true });
  // drizzle-orm resolves from here. The scratch copy goes under `.cache` in it.
  symlinkSync(
    resolve(import.meta.dirname, "../../node_modules"),
    join(dir, "node_modules"),
    "junction"
  );
  writeFileSync(join(dir, "package.json"), `{ "type": "module" }`);
  writeFileSync(
    join(dir, "drizzle.config.ts"),
    `export default { dialect: "postgresql", out: "./migrations", schema: "./src/schema/*.ts" };\n`
  );
  writeFileSync(join(dir, "migrations/0000_notes.sql"), MIGRATION);
  writeFileSync(
    join(dir, "migrations/meta/_journal.json"),
    JSON.stringify(journal)
  );
  writeFileSync(
    join(dir, "migrations/meta/0000_snapshot.json"),
    JSON.stringify(snapshot)
  );
});

afterEach(() => {
  rmSync(dir, { force: true, recursive: true });
});

describe(schemaDrift, () => {
  it("passes when the migrations hold every table", () => {
    table('id: text("id").primaryKey()');

    expect(schemaDrift(dir)).toStrictEqual({ kind: "none" });
  });

  it("answers the missing SQL for a new column, and writes no migration", () => {
    table('body: text("body"), id: text("id").primaryKey()');

    expect(schemaDrift(dir)).toMatchObject({
      kind: "stale",
      sql: 'ALTER TABLE "notes" ADD COLUMN "body" text;',
    });
    expect(readdirSync(join(dir, "migrations"))).toStrictEqual([
      "0000_notes.sql",
      "meta",
    ]);
  });

  it("fails on a renamed column, which drizzle-kit asks about", () => {
    table('key: text("key").primaryKey()');

    expect(schemaDrift(dir).kind).toBe("stale");
  });

  it("passes a package with no table and no migration", () => {
    rmSync(join(dir, "migrations"), { recursive: true });

    expect(schemaDrift(dir)).toStrictEqual({ kind: "none" });
    expect(existsSync(join(dir, "migrations"))).toBeFalsy();
  });
});
