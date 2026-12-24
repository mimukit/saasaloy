// Holds the count of type and lint escape hatches to a checked-in budget, per area. One
// `as unknown as` or `oxlint-disable` is often right, and a review reads it; a slow pile of
// them is how a type contract stops meaning anything, and no single review sees the pile.
// A count above BUDGET fails. Remove the new hatch, or raise its number below in the same
// change and say why in the commit body. A count below BUDGET passes, so lower the number
// when you remove one.
//
// Every `oxlint-disable*` directive also carries its reason: after ` -- ` on the same line,
// or in the comment directly above it. Those were the two forms in use when this test landed.
//
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { withoutComments } from "./source-imports.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CODE = /\.(?:[cm]?[jt]s|tsx|jsx|astro)$/;
const GENERATED = /\.(?:gen|generated)\.[cm]?[jt]sx?$/;
const SELF = "scripts/escape-hatches.test.ts";

const KINDS = [
  "oxlint-disable",
  "as unknown as",
  "@ts-expect-error",
  "@ts-ignore",
  "@ts-nocheck",
  "as any",
] as const;
type Kind = (typeof KINDS)[number];
type Counts = Record<Kind, number>;

/** The most of each kind an area may hold. */
const BUDGET: Readonly<Record<string, Counts>> = {
  "packages/cli/src": {
    "oxlint-disable": 7,
    "as unknown as": 10,
    "@ts-expect-error": 0,
    "@ts-ignore": 0,
    "@ts-nocheck": 0,
    "as any": 0,
  },
  scripts: {
    "oxlint-disable": 16,
    "as unknown as": 2,
    "@ts-expect-error": 0,
    "@ts-ignore": 0,
    "@ts-nocheck": 0,
    "as any": 0,
  },
  "modules/*/files": {
    "oxlint-disable": 58,
    "as unknown as": 52,
    "@ts-expect-error": 7,
    "@ts-ignore": 0,
    "@ts-nocheck": 0,
    "as any": 0,
  },
  "packages/cli/templates/base": {
    "oxlint-disable": 22,
    "as unknown as": 2,
    "@ts-expect-error": 2,
    "@ts-ignore": 0,
    "@ts-nocheck": 0,
    "as any": 0,
  },
};

const DIRECTIVE =
  /(?:\/\/|\/\*)\s*(oxlint-disable(?:-next-line|-line)?|@ts-expect-error|@ts-ignore|@ts-nocheck)\b(.*)$/gm;
const UNKNOWN_CAST = /\bas\s+unknown\s+as\b/g;
const ANY_CAST = /\bas\s+any\b(?=\s*(?:[);,\]}>|&?:]|$))/gm;

/** True when `line` is a comment that is not itself a directive. */
function reasonAbove(line: string | undefined): boolean {
  const trimmed = (line ?? "").trim();
  const comment =
    /^(?:\/\/|\/\*|\*|\{\/\*)/.test(trimmed) || /\*\/\}?$/.test(trimmed);
  return (
    comment &&
    !/oxlint-disable|@ts-(?:expect-error|ignore|nocheck)/.test(trimmed)
  );
}

function emptyCounts(): Counts {
  return Object.fromEntries(KINDS.map((kind) => [kind, 0])) as Counts;
}

/** The hatches in one file, and one problem per `oxlint-disable` without a reason. */
function scan(
  path: string,
  text: string
): { counts: Counts; problems: string[] } {
  const counts = emptyCounts();
  const problems: string[] = [];
  const lines = text.split("\n");
  for (const match of text.matchAll(DIRECTIVE)) {
    const name = match[1] ?? "";
    const kind: Kind = name.startsWith("oxlint-disable")
      ? "oxlint-disable"
      : (name as Kind);
    counts[kind] += 1;
    const rest = (match[2] ?? "").replace(/\*\/.*$/, "");
    const line = text.slice(0, match.index).split("\n").length;
    if (
      kind === "oxlint-disable" &&
      !/\s--\s+\S/.test(rest) &&
      !reasonAbove(lines[line - 2])
    ) {
      problems.push(
        `${path}:${line}: give the reason, as \`// ${name} <rule> -- <why this line is the exception>\` or in a comment on the line above`
      );
    }
  }
  const code = withoutComments(text);
  counts["as unknown as"] = [...code.matchAll(UNKNOWN_CAST)].length;
  counts["as any"] = [...code.matchAll(ANY_CAST)].length;
  return { counts, problems };
}

function codeFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return ["node_modules", "dist", ".astro", ".wrangler", ".turbo"].includes(
        entry.name
      )
        ? []
        : codeFiles(path);
    }
    return CODE.test(entry.name) && !GENERATED.test(entry.name) ? [path] : [];
  });
}

function areaFiles(area: string): string[] {
  const dirs =
    area === "modules/*/files"
      ? readdirSync(join(ROOT, "modules")).map((name) =>
          join(ROOT, "modules", name, "files")
        )
      : [join(ROOT, area)];
  return dirs
    .flatMap(codeFiles)
    .map((file) => relative(ROOT, file))
    .filter((file) => file !== SELF);
}

describe("scan", () => {
  it("counts each kind and skips prose and generated names", () => {
    const { counts } = scan(
      "a.ts",
      [
        "// oxlint-disable-next-line no-alert -- a fallback",
        "/* oxlint-disable no-console -- a CLI prints */",
        "// @ts-expect-error a wrong type is the case under test",
        "const a = b as unknown as C;",
        "const d = e as any;",
        "// the same as any other flag, and as unknown as before",
      ].join("\n")
    );
    assert.deepEqual(counts, {
      "oxlint-disable": 2,
      "as unknown as": 1,
      "@ts-expect-error": 1,
      "@ts-ignore": 0,
      "@ts-nocheck": 0,
      "as any": 1,
    });
  });

  it("takes a reason after -- or in the comment above", () => {
    for (const text of [
      "// oxlint-disable-next-line no-alert -- a fallback\nalert(1);",
      "// the plain fallback\n// oxlint-disable-next-line no-alert\nalert(1);",
      "{/* the plain fallback */}\n{/* oxlint-disable-next-line no-alert */}",
    ]) {
      assert.deepEqual(scan("a.ts", text).problems, [], text);
    }
  });

  it("asks for a reason on a bare oxlint-disable", () => {
    const { problems } = scan(
      "a.ts",
      "const a = 1;\n// oxlint-disable-next-line no-bitwise -- why\n// oxlint-disable-next-line no-bitwise\nconst b = a | 1;"
    );
    assert.deepEqual(problems, [
      "a.ts:3: give the reason, as `// oxlint-disable-next-line <rule> -- <why this line is the exception>` or in a comment on the line above",
    ]);
  });
});

describe("escape hatches", () => {
  const scanned = Object.keys(BUDGET).map((area) => {
    const counts = emptyCounts();
    const problems: string[] = [];
    const files = areaFiles(area);
    for (const file of files) {
      const found = scan(file, readFileSync(join(ROOT, file), "utf-8"));
      for (const kind of KINDS) {
        counts[kind] += found.counts[kind];
      }
      problems.push(...found.problems);
    }
    return { area, counts, problems, files };
  });

  it("finds each area's files", () => {
    for (const { area, files } of scanned) {
      assert.ok(
        files.length > 0,
        `${area} holds no code files; is the path still right?`
      );
    }
  });

  it("stay within BUDGET in every area", () => {
    const over = scanned.flatMap(({ area, counts }) =>
      KINDS.filter((kind) => counts[kind] > (BUDGET[area]?.[kind] ?? 0)).map(
        (kind) =>
          `${area}: ${counts[kind]} "${kind}", budget ${BUDGET[area]?.[kind] ?? 0}. Remove the new one, or raise BUDGET["${area}"]["${kind}"] in ${SELF} in the same change and give the reason in the commit body`
      )
    );
    assert.deepEqual(over, []);
  });

  it("give every oxlint-disable its reason", () => {
    assert.deepEqual(
      scanned.flatMap(({ problems }) => problems),
      []
    );
  });
});
