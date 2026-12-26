import type { MergeInput, MergeOutput, TextMerger } from "./merge.js";

// The merge of `packages/env/.env.example`. `saasaloy add` renders the key blocks again,
// in another order, so a text merge conflicts on a key the project added by hand and on a
// value it typed (#389). The file's header promises that both survive.
//
// The merge takes those two kinds of edit out of the project's file, merges what is left
// as text, and puts them back: a typed value on its key, and an added key at the end of
// its own `# @services` section. Any other edit, such as a changed comment or a removed
// key, goes through the text merge. When that still conflicts, the whole file takes the
// plain text merge, so an added key never lands on the upstream side of a marker.

interface Entry {
  key: string;
  value: string;
  /** The first comment line directly above the key, or the key's own line. */
  start: number;
  /** The key's line. */
  end: number;
  /** The `# @services` line above the key; `undefined` when there is none. */
  section: number | undefined;
}

const SECTION = /^\s*#\s*@services\b(.*)$/;
const KEY = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;

function scan(lines: readonly string[]): Entry[] {
  const entries: Entry[] = [];
  let section: number | undefined;
  let comment: number | undefined;
  for (const [i, line] of lines.entries()) {
    if (SECTION.test(line)) {
      section = i;
      comment = undefined;
    } else if (line.trimStart().startsWith("#")) {
      comment ??= i;
    } else {
      const match = KEY.exec(line);
      if (match) {
        entries.push({
          end: i,
          key: match[1] ?? "",
          section,
          start: comment ?? i,
          value: match[2] ?? "",
        });
      }
      comment = undefined;
    }
  }
  return entries;
}

function byKey(entries: readonly Entry[]): Map<string, Entry> {
  return new Map(entries.map((entry) => [entry.key, entry]));
}

/** The services of a section line, sorted, so two spellings of one set compare equal. */
function servicesOf(line = ""): string {
  return (SECTION.exec(line)?.[1] ?? "")
    .split(/[\s,]+/)
    .filter(Boolean)
    .toSorted()
    .join(" ");
}

const withoutBlankLines = (text: string): string =>
  text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .join("\n");

/** One key the project added: its section line, and its comment and key lines. */
interface Addition {
  section: string;
  lines: string[];
}

function insert(lines: string[], addition: Addition): string[] {
  const services = servicesOf(addition.section);
  const last = scan(lines).findLast(
    (entry) =>
      entry.section !== undefined &&
      servicesOf(lines[entry.section]) === services
  );
  if (last !== undefined) {
    return lines.toSpliced(last.end + 1, 0, "", ...addition.lines);
  }
  const end = lines.findLastIndex((line) => line.trim() !== "") + 1;
  return [
    ...lines.slice(0, end),
    "",
    addition.section,
    "",
    ...addition.lines,
    "",
  ];
}

export async function mergeEnvExample(
  input: MergeInput,
  text: TextMerger
): Promise<MergeOutput> {
  if (input.base === undefined) {
    return text.merge(input);
  }
  const mineLines = input.mine.split("\n");
  const mine = scan(mineLines);
  const base = scan(input.base.split("\n"));
  const theirs = scan(input.theirs.split("\n"));
  const baseKeys = byKey(base);
  const theirsKeys = byKey(theirs);
  const added = mine.filter((entry) => !baseKeys.has(entry.key));
  // A key written twice, or one with no section, has no single place to go back to.
  if (
    [mine, base, theirs].some((side) => byKey(side).size !== side.length) ||
    added.some((entry) => entry.section === undefined)
  ) {
    return text.merge(input);
  }

  const values = new Map<string, string>();
  const additions: Addition[] = [];
  const dropped = new Set<number>();
  const rest = [...mineLines];
  const drop = (from: number, to: number): void => {
    for (let i = from; i <= to; i++) {
      dropped.add(i);
    }
    if (mineLines[to + 1]?.trim() === "") {
      dropped.add(to + 1);
    }
  };

  for (const entry of mine) {
    const old = baseKeys.get(entry.key);
    if (old !== undefined) {
      // Upstream dropped the key: the typed value stays in the text merge, as a conflict.
      if (old.value !== entry.value && theirsKeys.has(entry.key)) {
        values.set(entry.key, entry.value);
        rest[entry.end] = `${entry.key}=${old.value}`;
      }
      continue;
    }
    if (theirsKeys.has(entry.key)) {
      values.set(entry.key, entry.value);
    } else {
      additions.push({
        lines: mineLines.slice(entry.start, entry.end + 1),
        section: mineLines[entry.section ?? 0] ?? "",
      });
    }
    drop(entry.start, entry.end);
  }
  // A section the project wrote for its own keys alone goes with them.
  const kept = new Set(
    mine.filter((entry) => baseKeys.has(entry.key)).map((e) => e.section)
  );
  for (const { section } of added) {
    if (section !== undefined && !kept.has(section)) {
      drop(section, section);
    }
  }

  const stripped = rest.filter((_, i) => !dropped.has(i)).join("\n");
  const merged: MergeOutput =
    withoutBlankLines(stripped) === withoutBlankLines(input.base)
      ? { conflicts: 0, content: input.theirs }
      : await text.merge({ ...input, mine: stripped });

  if (merged.conflicts > 0) {
    return text.merge(input);
  }

  let lines = merged.content.split("\n").map((line) => {
    const key = KEY.exec(line)?.[1];
    const value = key === undefined ? undefined : values.get(key);
    return value === undefined ? line : `${key}=${value}`;
  });
  for (const addition of additions) {
    lines = insert(lines, addition);
  }
  return { conflicts: 0, content: lines.join("\n") };
}
