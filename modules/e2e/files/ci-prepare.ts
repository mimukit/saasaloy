import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

import { ROOT } from "./lib/project.ts";

// The first part of `pnpm ci:prepare:e2e`: write `packages/env/.env`, the gitignored file
// `pnpm env:setup` reads, which a fresh runner does not have. The suite starts the real apps,
// so it needs the full `env:setup` and not only `ci:prepare:env`: that one leaves a
// `# @generate-local` secret blank and never names a key that has no value.

/**
 * The example's text, with a blank `DATABASE_URL` set to the job's own. The Postgres driver
 * ships the key blank and `env:setup` refuses a blank key. The URL names a server, not the
 * project's database: `db:setup` creates that one later and writes its URL over this value.
 */
export function ciValues(example: string, env: NodeJS.ProcessEnv): string {
  const url = env.DATABASE_URL;
  return url
    ? example.replace(/^DATABASE_URL=[ \t]*$/m, () => `DATABASE_URL=${url}`)
    : example;
}

if (import.meta.main) {
  const values = path.resolve(ROOT, "packages/env/.env");
  // A checkout that has the file is a developer's, and the file may hold their only copy
  // of a value.
  if (existsSync(values)) {
    console.log("Kept packages/env/.env: it already exists.");
  } else {
    const example = readFileSync(`${values}.example`, "utf-8");
    writeFileSync(values, ciValues(example, process.env));
    console.log("Created packages/env/.env from packages/env/.env.example.");
  }
}
