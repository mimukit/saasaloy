import { posix } from "node:path";

// A module that ships UI writes a **block** into the ui package's blocks folder, exactly
// like every block the base ships, and nothing puts it on a page. There is no descriptor
// field for that: the signal is the target itself, `@ui/blocks/<name>.tsx`, and the
// convention is the alias prefix (ADR 0030). `add` reads it to print the wire-up pointer,
// `remove` reads it to say what deleting the file does not undo.
//
// The check runs against the *resolved* target, because that is what a plan carries by
// the time either command reports on it — so resolve the folder back through the same
// alias map the applier used rather than hardcoding one project layout.

const UI_ALIAS = "@ui";
const BLOCKS_DIR = "blocks";

// What `saasaloy init` writes into a fresh project's saasaloy.json. A project that has
// dropped the alias still gets a truthful answer for the layout the base ships.
const DEFAULT_UI_ROOT = "packages/ui/src";

function uiRoot(aliases: Record<string, string>): string {
  return aliases[UI_ALIAS] ?? DEFAULT_UI_ROOT;
}

/** The project-relative POSIX prefix every ui block target starts with. */
export function uiBlocksPrefix(aliases: Record<string, string>): string {
  return `${uiRoot(aliases)}/${BLOCKS_DIR}/`;
}

/**
 * The subset of `files` that land in the ui package's blocks folder. Generic over the
 * caller's own file type so `add` keeps its `module` and `remove` keeps its action.
 */
export function uiBlockFiles<T extends { target: string }>(
  files: readonly T[],
  aliases: Record<string, string>
): T[] {
  const prefix = uiBlocksPrefix(aliases);
  return files.filter((file) => file.target.startsWith(prefix));
}

/** The files that put a component on a page: a page, a route, or an app's entry. */
const PAGE = /^apps\/[^/]+\/src\/(?:(?:pages|routes)\/|main\.tsx$)/;
const TEST_FILE = /\.(?:test|vitest|spec)\.[a-z]+$/;
const TYPE_IMPORT = /\bimport\s+type\s[^;]*?\sfrom\s*["'][^"']+["']/g;
const IMPORT = /\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
const SUFFIXES = ["", ".tsx", ".ts", ".astro", "/index.tsx", "/index.ts"];

/**
 * The project files a page reaches through imports, the pages included. `add` uses it to
 * tell a block that needs a page from one an app already renders (#389). `isPage` narrows
 * the pages to start from. A type-only import renders nothing, so it is skipped.
 */
export function filesOnPages(
  files: ReadonlyMap<string, string>,
  aliases: Record<string, string>,
  isPage: (path: string) => boolean = () => true
): Set<string> {
  const roots = Object.entries({ ...aliases, "@repo/ui": uiRoot(aliases) });
  const locate = (from: string, specifier: string): string | undefined => {
    const alias = roots.find(([name]) => specifier.startsWith(`${name}/`));
    const path = specifier.startsWith(".")
      ? posix.join(posix.dirname(from), specifier)
      : alias && posix.join(alias[1], specifier.slice(alias[0].length));
    return path === undefined
      ? undefined
      : SUFFIXES.map((suffix) => path + suffix).find((name) => files.has(name));
  };

  const reached = new Set(
    [...files.keys()].filter(
      (path) => PAGE.test(path) && !TEST_FILE.test(path) && isPage(path)
    )
  );
  // A Set visits an entry added during the loop, so this walks the whole import graph.
  for (const path of reached) {
    const source = (files.get(path) ?? "").replaceAll(TYPE_IMPORT, "");
    for (const [, specifier = ""] of source.matchAll(IMPORT)) {
      const target = locate(path, specifier);
      if (target !== undefined) {
        reached.add(target);
      }
    }
  }
  return reached;
}
