// Descriptor keys a released descriptor may carry and this CLI's schema no longer accepts
// (plan 0117, "Old descriptors at an old ref"). The render of an older release still has
// to load that release's descriptors: it is the base of a merge, a side a conversion
// proves a hash against, and the source `env` reads a pinned module's variables from. So
// a read at a ref that is not the running CLI's own translates each retired key into the
// shape that replaced it before the schema check. A read of the running registry never
// translates, and the schema refuses the key there.
//
// The retired keys:
//
//   - `onlyWith: X` on a `files[]` or `scaffolds[].files[]` entry (#99, retired by ADR
//     0065). It shipped the entry only while module X was installed, which is exactly
//     `when: { installed: [X] }`. Every released use names one of the two SQL drivers,
//     so with `database-postgres` installed an old render keeps one source per target:
//     the `.pg.ts` twin.
//   - The four table patch kinds (plan 0116, Phase 7). Each wrote a registration table
//     into a file the owner keeps, and is now an `entries` row into a table of one shape.

import type { TableShape } from "./schema.js";

type Entry = Record<string, unknown>;

/** Each retired table patch kind, and the shape of the table its `entries` row joins. */
export const LEGACY_TABLE_KINDS: ReadonlyMap<string, TableShape> = new Map([
  ["chained-route", "routes"],
  ["const-array", "objects"],
  ["nav-entry", "nav"],
  ["plugin-array", "calls"],
]);

/** The retired table kind a patch names, or `undefined` for any other patch. */
export function legacyTableKind(patch: unknown): string | undefined {
  if (!isEntry(patch) || typeof patch.kind !== "string") {
    return undefined;
  }
  return LEGACY_TABLE_KINDS.has(patch.kind) ? patch.kind : undefined;
}

function isEntry(value: unknown): value is Entry {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One file entry with `onlyWith: X` turned into `when.installed` holding X. */
function translateFile(file: unknown): unknown {
  if (!isEntry(file) || !("onlyWith" in file)) {
    return file;
  }
  const { onlyWith, ...rest } = file;
  if (typeof onlyWith !== "string") {
    // Not a shape any release wrote: leave it for the schema to refuse.
    return file;
  }
  if (rest.when !== undefined && !isEntry(rest.when)) {
    // A malformed `when` stays as written, so the schema refuses it rather than the
    // translation replacing it with a valid condition.
    return file;
  }
  const when: Entry = isEntry(rest.when) ? rest.when : {};
  if (when.installed !== undefined && !Array.isArray(when.installed)) {
    return file;
  }
  const installed = (when.installed as unknown[] | undefined) ?? [];
  return {
    ...rest,
    when: {
      ...when,
      installed: installed.includes(onlyWith)
        ? [...installed]
        : [...installed, onlyWith],
    },
  };
}

function translateFiles(files: unknown): unknown {
  return Array.isArray(files) ? files.map(translateFile) : files;
}

/**
 * A copy of a raw descriptor with its legacy table patches taken out. They are dropped,
 * not run, so the base of a file that held a table is the file the module shipped, which
 * is the file a version 1 manifest hashed (plan 0116, "An old project with inline tables").
 */
function dropLegacyTablePatches(raw: Entry): Entry {
  if (!Array.isArray(raw.patches)) {
    return raw;
  }
  return {
    ...raw,
    patches: raw.patches.filter(
      (patch: unknown) => legacyTableKind(patch) === undefined
    ),
  };
}

/**
 * A copy of a raw descriptor with every retired key translated into its replacement and
 * every legacy table patch dropped. The input is never changed. A value that is not a
 * descriptor object comes back as is.
 */
export function normalizeRetiredKeys(raw: unknown): unknown {
  if (!isEntry(raw)) {
    return raw;
  }
  const out: Entry = { ...dropLegacyTablePatches(raw) };
  if ("files" in raw) {
    out.files = translateFiles(raw.files);
  }
  if (Array.isArray(raw.scaffolds)) {
    out.scaffolds = raw.scaffolds.map((scaffold: unknown) =>
      isEntry(scaffold) && "files" in scaffold
        ? { ...scaffold, files: translateFiles(scaffold.files) }
        : scaffold
    );
  }
  return out;
}
