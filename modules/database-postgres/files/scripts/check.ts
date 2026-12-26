import { resolve } from "node:path";
import { readFlags, run, say } from "./lib/context.ts";
import { schemaDrift } from "./lib/drift.ts";

// `pnpm --filter @repo/db db:check`: whether `migrations/` holds every change in
// `src/schema/`. It is a gate: it exits 1 when a table changed and `db:generate` did not
// run. The package's `test` script runs it, so `pnpm test` stops here before Vitest.

await run(() => {
  readFlags([]);
  const drift = schemaDrift(resolve(import.meta.dirname, ".."));
  if (drift.kind === "broken") {
    throw new Error(`The migrations do not fit together.\n\n${drift.output}`);
  }
  if (drift.kind === "stale") {
    throw new Error(
      [
        "The tables in packages/db/src/schema/ need a migration that packages/db/migrations/ does not hold.",
        "Run pnpm --filter @repo/db db:generate, review the SQL, and commit it with the table.",
        "",
        drift.sql || drift.output,
      ].join("\n")
    );
  }
  say("The migrations match the tables.");
  return Promise.resolve();
});
