import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";

// The schema drift check behind `pnpm --filter @repo/db db:check`. It asks drizzle-kit for
// the migration the tables still need, and writes that answer into a scratch copy of
// `migrations/`, never into the real folder. It opens no connection.
//
// drizzle-kit has no dry run, so the scratch config is the project's own with another
// `out`. It sits under `node_modules/.cache/`, inside the package, because drizzle-kit
// resolves the config's imports from there and git ignores the folder.

export type Drift =
  | { kind: "none" }
  /** `drizzle-kit check` refused the migrations themselves, such as two with one parent. */
  | { kind: "broken"; output: string }
  /** The tables need a migration. `sql` is empty when drizzle-kit stopped to ask first. */
  | { kind: "stale"; output: string; sql: string };

const BIN = resolve(import.meta.dirname, "../../node_modules/.bin/drizzle-kit");

function drizzleKit(dir: string, args: string[]) {
  // `ignore` for stdin: a renamed column makes drizzle-kit ask a question, and with no
  // terminal it stops with an error instead of waiting for an answer.
  const result = spawnSync(BIN, args, {
    cwd: dir,
    encoding: "utf-8",
    shell: process.platform === "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) {
    throw result.error;
  }
  return {
    ok: result.status === 0,
    output: `${result.stdout}${result.stderr}`.trim(),
  };
}

/** What drizzle-kit prints when the tables need no migration. */
const IN_SYNC = "No schema changes";

const filesIn = (dir: string, extension: string) =>
  existsSync(dir)
    ? readdirSync(dir).filter((name) => name.endsWith(extension))
    : [];

/** Compare the tables of the package at `dir` with its `migrations/`. */
export function schemaDrift(dir: string): Drift {
  const migrations = join(dir, "migrations");
  if (
    filesIn(join(dir, "src/schema"), ".ts").length === 0 &&
    filesIn(migrations, ".sql").length === 0
  ) {
    // No table yet. drizzle-kit fails on an empty schema folder.
    return { kind: "none" };
  }
  const cache = join(dir, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  const scratch = mkdtempSync(join(cache, "db-check-"));
  try {
    const out = join(scratch, "migrations");
    if (existsSync(migrations)) {
      cpSync(migrations, out, { recursive: true });
      const checked = drizzleKit(dir, ["check"]);
      if (!checked.ok) {
        return { kind: "broken", output: checked.output };
      }
    }
    writeFileSync(
      join(scratch, "drizzle.config.ts"),
      [
        `import config from "../../../drizzle.config";`,
        `export default { ...config, out: ${JSON.stringify(`./${relative(dir, out)}`)} };`,
        "",
      ].join("\n")
    );
    const generated = drizzleKit(dir, [
      "generate",
      `--config=${relative(dir, join(scratch, "drizzle.config.ts"))}`,
    ]);
    const known = new Set(filesIn(migrations, ".sql"));
    const added = filesIn(out, ".sql").filter((name) => !known.has(name));
    // Exit 0 and no new file are not enough: on a renamed column drizzle-kit stops at its
    // question, writes nothing and still exits 0.
    if (
      generated.ok &&
      added.length === 0 &&
      generated.output.includes(IN_SYNC)
    ) {
      return { kind: "none" };
    }
    return {
      kind: "stale",
      output: generated.output,
      sql: added
        .map((name) => readFileSync(join(out, name), "utf-8").trim())
        .join("\n"),
    };
  } finally {
    rmSync(scratch, { force: true, recursive: true });
  }
}
