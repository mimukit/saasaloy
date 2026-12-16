// Guards the `docs/` naming rule in AGENTS.md: every artifact is
// `NNNN-<type>-<slug>-YYYY-MM-DD.md`, and the serial is unique within its directory. A
// duplicate serial makes "plan 0059" or "ADR 0064" name two documents, and a citation then
// points at whichever one the reader opens first. An ADR's title repeats its number, because
// `docs/wiki/generated/adr.md` and every "ADR NNNN" citation read the number from there too.
//
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DOCS = join(ROOT, "docs");

/** Directories the rule does not cover, with the reason. */
const EXEMPT: Readonly<Record<string, string>> = {
  wiki: "reader-facing pages are named for the reader, and links into them must stay stable",
  status: "statuskit snapshots are gitignored and thrown away",
  verify: "verifykit proof bundles are gitignored and thrown away",
};

/** The `<type>` segment each directory's files carry where it differs from the directory name. */
const TYPES: Readonly<Record<string, string>> = {
  plans: "plan",
  retros: "retro",
};

const NAME =
  /^(?<serial>\d{4})-(?<type>[a-z]+)-(?<slug>[a-z0-9]+(?:-[a-z0-9]+)*)-(?<date>\d{4}-\d{2}-\d{2})\.md$/;

function expectedType(dir: string): string {
  return TYPES[dir] ?? dir;
}

function validDate(date: string): boolean {
  const parsed = new Date(`${date}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === date
  );
}

/**
 * One problem per broken rule in one `docs/<dir>` listing. `heading` returns an ADR's first
 * line, so the check runs on fixtures without touching the disk.
 */
function serialProblems(
  dir: string,
  files: readonly string[],
  heading: (file: string) => string = () => ""
): string[] {
  const problems: string[] = [];
  const owners = new Map<string, string[]>();
  const type = expectedType(dir);
  for (const file of files.filter((name) => name.endsWith(".md")).toSorted()) {
    const path = `docs/${dir}/${file}`;
    const match = NAME.exec(file);
    if (!match?.groups) {
      problems.push(
        `${path}: rename it to NNNN-${type}-<slug>-YYYY-MM-DD.md, with the next unused serial in docs/${dir}/ and every reference to the old name updated`
      );
      continue;
    }
    const { serial = "", type: found = "", date = "" } = match.groups;
    owners.set(serial, [...(owners.get(serial) ?? []), file]);
    if (found !== type) {
      problems.push(
        `${path}: the type segment is "${found}"; files in docs/${dir}/ use "${type}"`
      );
    }
    if (!validDate(date)) {
      problems.push(`${path}: ${date} is not a calendar date`);
    }
    if (dir === "adr") {
      const title = heading(file);
      if (!title.startsWith(`# ${serial}`)) {
        problems.push(
          `${path}: the title "${title}" must start with "# ${serial}", the number in the file name`
        );
      }
    }
  }
  for (const [serial, names] of owners) {
    if (names.length > 1) {
      problems.push(
        `docs/${dir}/: serial ${serial} is used by ${names.join(", ")}; give every file but the first created (git log --diff-filter=A) the next unused serial and update its references`
      );
    }
  }
  return problems;
}

describe("serialProblems", () => {
  it("accepts unique, well-formed names", () => {
    assert.deepEqual(
      serialProblems("plans", [
        "0001-plan-a-2026-01-01.md",
        "0002-plan-b-c-2026-01-02.md",
      ]),
      []
    );
  });

  it("names a reused serial with every file that holds it", () => {
    const problems = serialProblems("qa", [
      "0001-qa-a-2026-01-01.md",
      "0001-qa-b-2026-01-02.md",
    ]);
    assert.equal(problems.length, 1);
    assert.match(
      problems[0] ?? "",
      /serial 0001 is used by 0001-qa-a.*, 0001-qa-b/
    );
  });

  it("rejects a name with no serial or a prefix before it", () => {
    assert.equal(serialProblems("qa", ["qa-a-2026-01-01.md"]).length, 1);
    assert.equal(
      serialProblems("adr", ["adr-0034-a-2026-01-01.md"], () => "# 0034")
        .length,
      1
    );
  });

  it("rejects a type segment that does not match the directory", () => {
    assert.match(
      serialProblems("plans", ["0001-qa-a-2026-01-01.md"])[0] ?? "",
      /use "plan"/
    );
  });

  it("rejects an impossible date", () => {
    assert.match(
      serialProblems("qa", ["0001-qa-a-2026-02-30.md"])[0] ?? "",
      /not a calendar date/
    );
  });

  it("rejects an ADR whose title carries another number", () => {
    assert.match(
      serialProblems(
        "adr",
        ["0036-adr-a-2026-01-01.md"],
        () => "# 0031 — A"
      )[0] ?? "",
      /must start with "# 0036"/
    );
    assert.deepEqual(
      serialProblems("adr", ["0036-adr-a-2026-01-01.md"], () => "# 0036: A"),
      []
    );
  });
});

describe("docs/ artifact names", () => {
  const dirs = readdirSync(DOCS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !(entry.name in EXEMPT))
    .map((entry) => entry.name);

  it("finds the directories the rule covers", () => {
    for (const dir of ["adr", "plans", "qa", "research"]) {
      assert.ok(dirs.includes(dir), `docs/${dir}/ was not scanned`);
    }
  });

  for (const dir of dirs) {
    it(`docs/${dir}/ holds one serial per file and the NNNN-${expectedType(dir)}-<slug>-YYYY-MM-DD.md form`, () => {
      const path = join(DOCS, dir);
      const heading = (file: string): string =>
        readFileSync(join(path, file), "utf-8").split("\n", 1)[0] ?? "";
      assert.deepEqual(serialProblems(dir, readdirSync(path), heading), []);
    });
  }
});
