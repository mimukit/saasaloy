// Reads import statements out of TypeScript and JavaScript as text, for the tests that
// guard which packages a shipped file may load. The repo's root `node_modules` lacks most
// of what a scaffold imports, so these tests cannot load the files they check.
//
// Imports node: builtins only. Node 24 strips the types.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const SOURCE = /\.(?:[cm]?[jt]s|tsx|jsx)$/;

/** One module reference in a source file. */
export interface SourceImport {
  /** The quoted module name, such as `@repo/env` or `./define.ts`. */
  specifier: string;
  /** True when nothing in the statement is loaded at runtime. */
  typeOnly: boolean;
  /** `line: statement`, with the statement on one line. */
  where: string;
}

/**
 * The source with each comment blanked and its line breaks kept, so a comment that names
 * a package is not read as an import and a reported line number stays true.
 */
export function withoutComments(source: string): string {
  const blank = (comment: string) => comment.replaceAll(/[^\n]/g, " ");
  return source
    .replaceAll(/\/\*[\s\S]*?\*\//g, blank)
    .replaceAll(
      /(^|[^:"'`\\])(\/\/[^\n]*)/g,
      (_match, before: string, comment: string) => `${before}${blank(comment)}`
    );
}

/** `type X`, `type { A }`, or `{ type A, type B }`: nothing in it is loaded at runtime. */
export function typeOnly(clause: string): boolean {
  if (/^type\b/.test(clause)) {
    return true;
  }
  const braces = /^\{([^}]*)\}$/.exec(clause);
  if (!braces) {
    return false;
  }
  const names = (braces[1] ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  return names.length > 0 && names.every((name) => /^type\s/.test(name));
}

/** `line: text`, with `text` collapsed onto one line. */
export function statement(source: string, index: number, text: string): string {
  const line = source.slice(0, index).split("\n").length;
  return `${line}: ${text.replaceAll(/\s+/g, " ")}`;
}

/** Every static, side-effect, dynamic and `require` import in `text`, in source order. */
export function sourceImports(text: string): SourceImport[] {
  const source = withoutComments(text);
  const found: (SourceImport & { index: number })[] = [];
  const statements =
    /^[ \t]*(?:import|export)\s+([^;]*?)\s*from\s*["']([^"']+)["']/gm;
  for (const match of source.matchAll(statements)) {
    found.push({
      index: match.index,
      specifier: match[2] ?? "",
      typeOnly: typeOnly((match[1] ?? "").trim()),
      where: statement(source, match.index, match[0]),
    });
  }
  const bare =
    /^[ \t]*import\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']|\brequire\s*\(\s*["']([^"']+)["']/gm;
  for (const match of source.matchAll(bare)) {
    found.push({
      index: match.index,
      specifier: match[1] ?? match[2] ?? match[3] ?? "",
      typeOnly: false,
      where: statement(source, match.index, match[0]),
    });
  }
  return found
    .toSorted((a, b) => a.index - b.index)
    .map(({ specifier, typeOnly: types, where }) => ({
      specifier,
      typeOnly: types,
      where,
    }));
}

/** Every source file under `dir`, skipping installed packages. */
export function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") {
        found.push(...sourceFiles(path));
      }
    } else if (SOURCE.test(entry.name)) {
      found.push(path);
    }
  }
  return found;
}
