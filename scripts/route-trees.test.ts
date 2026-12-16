// Holds each module's checked-in `src/routeTree.gen.ts` to what `tsr generate` writes for
// that module's own `src/routes/`. A scaffolded project's Vite plugin rewrites the tree on
// its first build, but the project typechecks and lints the checked-in file before that,
// so a route added or renamed without a regenerated tree ships a project whose router
// does not know the route.
//
// The generator runs from the root's `@tanstack/router-cli` devDependency, in a temp copy
// of the routes, because it also rewrites a route file whose `createFileRoute` path is
// wrong. The test also holds that devDependency to the version each module pins, so a
// `pnpm deps:update` bump in a module cannot leave the comparison on an older generator.
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MODULES = join(ROOT, "modules");
const CLI = "@tanstack/router-cli";
const TSR = join(ROOT, "node_modules", CLI, "bin", "tsr.cjs");

/** The modules that ship a router: a `tsr.config.json` beside their `src/routes/`. */
function routerModules(): string[] {
  return readdirSync(MODULES)
    .filter((name) => existsSync(join(MODULES, name, "files/tsr.config.json")))
    .toSorted();
}

function devDependency(packageJson: string, name: string): string | undefined {
  const manifest = JSON.parse(readFileSync(packageJson, "utf-8")) as {
    devDependencies?: Record<string, string>;
  };
  return manifest.devDependencies?.[name];
}

describe("checked-in route trees", () => {
  const modules = routerModules();

  it("finds the modules that ship a route tree", () => {
    assert.ok(modules.includes("admin"), "modules/admin ships a route tree");
    assert.ok(modules.includes("app"), "modules/app ships a route tree");
  });

  for (const name of modules) {
    const files = join(MODULES, name, "files");

    it(`modules/${name} pins the generator version the root runs`, () => {
      assert.equal(
        devDependency(join(ROOT, "package.json"), CLI),
        devDependency(join(files, "package.json"), CLI),
        `Set "${CLI}" in the root package.json devDependencies to the version modules/${name}/files/package.json pins, then run \`pnpm install\`.`
      );
    });

    it(`modules/${name}/files/src/routeTree.gen.ts matches \`tsr generate\``, () => {
      const scratch = mkdtempSync(join(tmpdir(), `route-tree-${name}-`));
      try {
        cpSync(
          join(files, "tsr.config.json"),
          join(scratch, "tsr.config.json")
        );
        cpSync(join(files, "src/routes"), join(scratch, "src/routes"), {
          recursive: true,
        });
        execFileSync(process.execPath, [TSR, "generate"], {
          cwd: scratch,
          stdio: "pipe",
        });
        assert.equal(
          readFileSync(join(files, "src/routeTree.gen.ts"), "utf-8"),
          readFileSync(join(scratch, "src/routeTree.gen.ts"), "utf-8"),
          `modules/${name}/files/src/routeTree.gen.ts is stale. Regenerate it: cd modules/${name}/files && ../../../node_modules/.bin/tsr generate`
        );
      } finally {
        rmSync(scratch, { force: true, recursive: true });
      }
    });
  }
});
