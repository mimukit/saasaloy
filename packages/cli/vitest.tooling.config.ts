import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import type { Plugin } from "vitest/config";

// Runs, from the saasaloy repo, the Vitest tests that ship as project files but cannot run
// on `node --test`:
//
// - `tooling`: the base template's `packages/tooling` tests. In a generated project the
//   root `vitest.config.ts` collects them as the `packages/tooling` project and pnpm links
//   `@repo/env` as a workspace. Here the template is not a workspace, so nothing links it,
//   and the alias below points each `@repo/env/<name>` subpath at the template's
//   `packages/env/src/<name>.ts`, which is the same file its exports map names.
// - `config`: the base template's `packages/config` merge tests. In a generated project the
//   root `vitest.config.ts` collects them as the `packages/config` project. They import
//   only Vitest and the file beside them.
// - `ui`: the base template's `packages/ui` tests. In a generated project the root
//   `vitest.config.ts` collects them as the `packages/ui` project. They stub the browser
//   globals they touch and import only Vitest and the file beside them.
// - `db-scripts`: the database drivers' production script tests. They are stored as
//   `*.vitest.ts`, so `pnpm test:modules` (`node --test` over `*.test.ts`) skips them, and
//   the descriptor ships them as `*.test.ts`. They import only Vitest and the files beside
//   them. `readonly.vitest.ts` and `superadmin.vitest.ts` are the exception: they run on a
//   generated project's test database through the `postgres` driver, which this repo does
//   not install, so the project excludes them. They run in a generated project's own
//   `pnpm test`.
// - `base-ui`: the tests for the base template's `packages/ui/src/lib` date modules. Every
//   template file ships to projects, so these tests stay in this repo, in `test/base-ui/`,
//   and import the template source by relative path. The source imports its neighbours as
//   `@repo/ui/<layer>/<name>`, which nothing links here either, so the alias below points
//   each one at the template's `packages/ui/src/<layer>/<name>.ts`.
// - `web`: the base template's `apps/web` tests: the sitemap page list, the agent files
//   (`llms.txt` and the Markdown copy of the landing page), and the guard that
//   every primitive the site renders has an `@source` line. They import Vitest, Node, the
//   files beside them and the `landing.ts` copy, which the alias below points at the
//   template's `packages/ui/src`. The guard reads the template's files by path.
// - `module-files`: a module's shipped Vitest tests outside the database drivers, stored as
//   `*.vitest.ts` for the same reason as `db-scripts`, and importing only Vitest and Node.
//   It also runs `kvContract` over each `kv` provider. Those files stay in this repo, and
//   the shims beside each provider module resolve `../provider` and `../testing/contract`.
//
// - `module-ui`: tests over a module's React components, in `test/module-ui/`. A module
//   payload has no installed React in this repo, so `moduleUi` below resolves `@repo/ui` to
//   the module and the template sources, and an npm package to the copy `apps/web` installs.
//
// The root `test:base` script runs the template's `node:test` files and skips
// `packages/tooling`, `packages/config` and `packages/ui`, so each file runs on the one
// runner it imports.
const base = fileURLToPath(new URL("templates/base/", import.meta.url));
const modules = fileURLToPath(new URL("../../modules/", import.meta.url));
const baseUi = fileURLToPath(new URL("test/base-ui", import.meta.url));

const moduleUiTests = fileURLToPath(new URL("test/module-ui", import.meta.url));
const web = fileURLToPath(new URL("../../apps/web/", import.meta.url));

/** Resolves a module component's imports the way a generated project links them. */
const moduleUi: Plugin = {
  enforce: "pre",
  name: "module-ui",
  resolveId(id, importer) {
    const [, layer, folder, rest] =
      /^@repo\/ui\/([^/]+)\/(?:([^/]+)\/)?(.+)$/.exec(id) ?? [];
    if (layer !== undefined && rest !== undefined) {
      const path = [layer, folder, rest].filter(Boolean).join("/");
      const file = [
        `${modules}${folder ?? "shell"}/files/ui/${path}`,
        `${base}packages/ui/src/${path}`,
      ]
        .flatMap((stem) => [`${stem}.tsx`, `${stem}.ts`])
        .find((candidate) => existsSync(candidate));
      return file ?? null;
    }
    const fromSource =
      importer !== undefined &&
      [modules, base, moduleUiTests].some((root) => importer.startsWith(root));
    if (fromSource && /^(?:@base-ui|[a-z])/.test(id) && id !== "vitest") {
      return this.resolve(id, `${web}package.json`, { skipSelf: true });
    }
    return null;
  },
};

export default defineConfig({
  test: {
    projects: [
      {
        root: `${base}packages/tooling`,
        // The template's tsconfig extends `@repo/tsconfig`, which nothing links here
        // either. The transform needs nothing from it to strip types, so it skips the
        // lookup.
        oxc: { tsconfig: false },
        resolve: {
          alias: [
            {
              find: /^@repo\/env\/(.*)$/,
              replacement: `${base}packages/env/src/$1.ts`,
            },
          ],
        },
        test: {
          name: "tooling",
          environment: "node",
          include: ["src/**/*.test.ts"],
        },
      },
      {
        root: `${base}packages/config`,
        oxc: { tsconfig: false },
        test: {
          name: "config",
          environment: "node",
          include: ["src/**/*.test.ts"],
        },
      },
      {
        root: `${base}packages/ui`,
        oxc: { tsconfig: false },
        test: {
          name: "ui",
          environment: "node",
          include: ["src/**/*.test.ts"],
        },
      },
      {
        root: `${base}apps/web`,
        oxc: { tsconfig: false },
        resolve: {
          alias: [
            {
              find: /^@repo\/ui\/(content|lib)\/(.*)$/,
              replacement: `${base}packages/ui/src/$1/$2.ts`,
            },
          ],
        },
        test: {
          name: "web",
          environment: "node",
          include: ["src/**/*.test.ts"],
        },
      },
      {
        root: modules,
        oxc: { tsconfig: false },
        resolve: {
          alias: [
            {
              find: /^@repo\/env\/(.*)$/,
              replacement: `${base}packages/env/src/$1.ts`,
            },
          ],
        },
        test: {
          name: "module-files",
          environment: "node",
          include: [
            "storage-cloudflare/files/**/*.vitest.ts",
            "mobile/files/**/*.vitest.ts",
            "mobile-eas/files/**/*.vitest.ts",
            "kv/files/**/*.vitest.ts",
            "kv-*/files/**/*.vitest.ts",
          ],
        },
      },
      {
        root: modules,
        oxc: { tsconfig: false },
        test: {
          name: "db-scripts",
          environment: "node",
          include: ["database-*/files/scripts/**/*.vitest.ts"],
          exclude: [
            "database-postgres/files/scripts/lib/readonly.vitest.ts",
            "database-postgres/files/scripts/lib/superadmin.vitest.ts",
          ],
        },
      },
      {
        root: baseUi,
        oxc: { tsconfig: false },
        resolve: {
          alias: [
            {
              find: /^@repo\/ui\/(.*)$/,
              replacement: `${base}packages/ui/src/$1.ts`,
            },
          ],
        },
        test: {
          name: "base-ui",
          environment: "node",
          include: ["**/*.test.ts"],
        },
      },
      {
        root: moduleUiTests,
        oxc: { jsx: { runtime: "automatic" }, tsconfig: false },
        plugins: [moduleUi],
        test: {
          name: "module-ui",
          environment: "node",
          include: ["**/*.test.tsx"],
        },
      },
    ],
  },
});
