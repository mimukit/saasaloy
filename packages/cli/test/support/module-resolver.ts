// Resolves a module file's imports the way a generated project does, for
// `vitest.modules.config.ts` (#243).
//
// A shipped test is written for the project: `packages/validators/src/ecommerce.test.ts`
// imports `./phone`, a neighbour that another module puts there. In this repo the two files
// sit in two module folders, so nothing on disk answers `./phone`. This plugin reads every
// descriptor and the base template, maps each project path to the file here that a project
// gets, and resolves a shipped file's import against that map. An import the map does not
// answer falls through to the file on disk.
//
// Four imports have no file at all in this repo:
//
// - `@repo/config`, which a project composes out of the installed sections. It resolves to
//   `scripts/config-shim.ts`, which composes every module's section.
// - a generated table (`./providers.generated`), which the CLI writes. It resolves to a
//   module that exports each table with no rows, which is the file a project gets when no
//   installed module adds a row.
// - `./paths.ts` of `@repo/workers-testing`, which names files on disk. It resolves to
//   `contract-project.ts`, which names the files of a rendered project.
// - an npm package this repo does not install. That import stays unresolved, so a test that
//   needs `hono` or `drizzle-orm` belongs in `./project-only.ts`.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vitest/config";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const base = join(root, "packages/cli/templates/base");
const modulesDir = join(root, "modules");

/** The aliases the base template's `saasaloy.json` defines. */
const { aliases: BASE_ALIASES } = JSON.parse(
  readFileSync(join(base, "saasaloy.json"), "utf-8")
) as { aliases: Record<string, string> };

export interface FileEntry {
  path: string;
  target: string;
  untested?: string;
  when?: { testing?: boolean; installed?: string[] };
}

interface Table {
  id: string;
  file: string;
  shape: string;
}

export interface Descriptor {
  name: string;
  dependsOn?: string[];
  requiresOneOf?: string[];
  files?: FileEntry[];
  scaffolds?: {
    workspace: string;
    aliases?: Record<string, string>;
    files?: FileEntry[];
  }[];
  tables?: Table[];
}

/** One file a module ships: where it is here, and where a project gets it. */
export interface ShippedFile {
  module: string;
  /** Repo-relative path, such as `modules/kv/files/src/define.ts`. */
  source: string;
  /** Project-relative path, such as `packages/kv/src/define.ts`. */
  target: string;
  entry: FileEntry;
}

/** Every module descriptor, in name order. */
export function readDescriptors(): Descriptor[] {
  return readdirSync(modulesDir)
    .toSorted()
    .map((name) => join(modulesDir, name, "registry-item.json"))
    .filter((path) => existsSync(path))
    .map((path) => JSON.parse(readFileSync(path, "utf-8")) as Descriptor);
}

/** Expand `@alias/rest` to a project path. */
function expand(target: string, aliases: Record<string, string>): string {
  const [head = "", ...rest] = target.split("/");
  const dir = aliases[head];
  return dir === undefined ? target : posix.join(dir, ...rest);
}

function aliasTable(descriptors: Descriptor[]): Record<string, string> {
  return Object.assign(
    { ...BASE_ALIASES },
    ...descriptors.flatMap((descriptor) =>
      (descriptor.scaffolds ?? []).map((scaffold) => scaffold.aliases ?? {})
    )
  ) as Record<string, string>;
}

/** Every file every module ships, with the project path it lands at. */
export function shippedFiles(descriptors = readDescriptors()): ShippedFile[] {
  const aliases = aliasTable(descriptors);
  return descriptors.flatMap((descriptor) => {
    const at = (entry: FileEntry, target: string): ShippedFile => ({
      entry,
      module: descriptor.name,
      source: posix.join("modules", descriptor.name, entry.path),
      target,
    });
    return [
      ...(descriptor.files ?? []).map((entry) =>
        at(entry, expand(entry.target, aliases))
      ),
      ...(descriptor.scaffolds ?? []).flatMap((scaffold) =>
        (scaffold.files ?? []).map((entry) =>
          at(
            entry,
            entry.target.startsWith("@")
              ? expand(entry.target, aliases)
              : posix.join(scaffold.workspace, entry.target)
          )
        )
      ),
    ];
  });
}

const EXTENSIONS = ["", ".ts", ".tsx", "/index.ts"];
const GENERATED = "\0saasaloy-generated:";

/** The plugin. */
export function moduleResolver(): Plugin {
  const descriptors = readDescriptors();
  const files = shippedFiles(descriptors);
  const aliases = aliasTable(descriptors);
  const targetOf = new Map(files.map((file) => [file.source, file.target]));
  // Two drivers can ship one path; a file's own module answers first.
  const bySource = new Map<string, ShippedFile[]>();
  for (const file of files) {
    bySource.set(file.target, [...(bySource.get(file.target) ?? []), file]);
  }
  const tables = new Map<string, Table[]>();
  for (const table of descriptors.flatMap((item) => item.tables ?? [])) {
    const file = expand(table.file, aliases);
    tables.set(file, [...(tables.get(file) ?? []), table]);
  }

  /** The file here that a project holds at `target`, or a generated table's module id. */
  const locate = (target: string, module?: string): string | undefined => {
    for (const extension of EXTENSIONS) {
      const path = `${target}${extension}`;
      const owners = bySource.get(path) ?? [];
      const owner = owners.find((file) => file.module === module) ?? owners[0];
      if (owner) {
        return join(root, owner.source);
      }
      if (/\.\w+$/.test(path) && existsSync(join(base, path))) {
        return join(base, path);
      }
      if (tables.has(path)) {
        return `${GENERATED}${path}`;
      }
    }
    return undefined;
  };

  /** `@repo/<name>[/<sub>]` through the workspace's own `exports`. */
  const workspace = (id: string): string | undefined => {
    const [, name = "", rest] = /^@repo\/([^/]+)(?:\/(.+))?$/.exec(id) ?? [];
    const manifest = ["packages", "apps"]
      .map((folder) => `${folder}/${name}/package.json`)
      .map((path) => ({ dir: dirname(path), file: locate(path) }))
      .find(({ file }) => file !== undefined);
    if (manifest?.file === undefined) {
      return undefined;
    }
    const { exports: map = {} } = JSON.parse(
      readFileSync(manifest.file, "utf-8")
    ) as { exports?: Record<string, string> };
    const wanted = rest === undefined ? "." : `./${rest}`;
    for (const [key, value] of Object.entries(map)) {
      const [before = "", after] = key.split("*");
      const hit =
        after === undefined
          ? key === wanted
          : wanted.startsWith(before) && wanted.endsWith(after);
      if (hit) {
        const star = wanted.slice(
          before.length,
          wanted.length - (after?.length ?? 0)
        );
        const found = locate(
          posix.join(manifest.dir, value.replace("*", star))
        );
        if (found !== undefined) {
          return found;
        }
      }
    }
    return undefined;
  };

  return {
    enforce: "pre",
    load(id) {
      if (!id.startsWith(GENERATED)) {
        return null;
      }
      return (tables.get(id.slice(GENERATED.length)) ?? [])
        .map((table) => {
          const [head = "", ...rest] = table.id.split(/[.-]/);
          const name =
            head +
            rest
              .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
              .join("");
          return `export const ${name} = ${table.shape === "routes" ? "(app) => app" : "[]"};`;
        })
        .join("\n");
    },
    name: "saasaloy-module-files",
    resolveId(id, importer) {
      if (id === "@repo/config") {
        return join(root, "scripts/config-shim.ts");
      }
      if (id.startsWith("@repo/")) {
        return workspace(id) ?? null;
      }
      // `@admin/lib/auth`: the SPA's own `paths` entry, spelled as the alias is.
      if (aliases[id.split("/")[0] ?? ""] !== undefined) {
        return locate(expand(id, aliases)) ?? null;
      }
      if (!/^\.\.?\//.test(id) || importer === undefined) {
        return null;
      }
      const from = importer.slice(root.length);
      const target = targetOf.get(from);
      if (
        target === "packages/workers-testing/src/index.ts" &&
        id === "./paths.ts"
      ) {
        return join(root, "packages/cli/test/support/contract-project.ts");
      }
      // The project's answer comes first. `modules/email-ses/files/ses.ts` sits beside a
      // test that lands in `src/env/`, where `./ses` is a different file.
      return target === undefined
        ? null
        : (locate(posix.join(posix.dirname(target), id), from.split("/")[1]) ??
            null);
    },
  };
}
