import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/** The badge file, relative to the repo root. `pnpm docs:generate` writes it too. */
export const BADGES_PATH = "apps/web/public/badges.json";

/** The badge JSON for the module descriptors under `root`. */
export function badgesContent(root: string): string {
  const modules = globSync("modules/*/registry-item.json", {
    cwd: root,
  }).length;
  return `${JSON.stringify({ modules }, null, 2)}\n`;
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, "..");
  const target = resolve(root, BADGES_PATH);
  const content = badgesContent(root);
  const { modules } = JSON.parse(content) as { modules: number };
  if (process.argv.includes("--check")) {
    if (!existsSync(target) || readFileSync(target, "utf-8") !== content) {
      console.error(
        "badges:check: module count is stale. Run `pnpm docs:generate` and commit the result."
      );
      process.exitCode = 1;
    } else {
      console.log(`badges:check: ${modules} module descriptors match.`);
    }
  } else {
    writeFileSync(target, content);
    console.log(`badges:generate: wrote ${modules} modules to ${target}.`);
  }
}
