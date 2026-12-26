// Tests for the migration count in ./context.ts that `db:setup` reads to skip
// `db:migrate` on a project with no table yet.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { journalEntries } from "./context";

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(journal?: string): string {
  const root = mkdtempSync(path.join(tmpdir(), "pg-journal-"));
  roots.push(root);
  if (journal !== undefined) {
    const meta = path.join(root, "packages/db/migrations/meta");
    mkdirSync(meta, { recursive: true });
    writeFileSync(path.join(meta, "_journal.json"), journal);
  }
  return root;
}

describe(journalEntries, () => {
  it("counts zero when no migrations folder exists yet", () => {
    expect(journalEntries(makeRoot())).toBe(0);
  });

  it("counts zero for a journal with no entries", () => {
    expect(journalEntries(makeRoot('{"entries":[]}'))).toBe(0);
  });

  it("counts zero for a journal it cannot parse", () => {
    expect(journalEntries(makeRoot("{"))).toBe(0);
  });

  it("counts each migration drizzle-kit recorded", () => {
    expect(journalEntries(makeRoot('{"entries":[{"idx":0},{"idx":1}]}'))).toBe(
      2
    );
  });
});
