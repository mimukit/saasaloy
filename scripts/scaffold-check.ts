// The `scaffold` job in ci.yml, as a script, so it runs the same on a laptop (issue #347).
//
// The repo's own gate lints and tests the template's files one by one, but a file only
// meets its neighbours inside a project: the type-aware lint pass, the imports between
// workspaces, a module's route tests. Research 0011 found a fresh scaffold from `main`
// failing `pnpm check` with 44 type-aware lint errors that every repo check had passed.
// This script builds that project on every push and runs its `pnpm check`.
//
// It follows the steps an agent's build takes (the `saasaloy-build` skill), with the
// locally built CLI and the repo's own `modules/` as the registry:
//
//   1. build the CLI;
//   2. `saasaloy init` with testing on, which installs, writes the env files and makes
//      the git repository;
//   3. `saasaloy add` the Validate and MVP modules on `database-postgres`, and `ci`, in one
//      call;
//   4. install, generate the migrations, set up the database, write the env files,
//      filling each key with no default the way the build skill does;
//   5. `pnpm check`: typecheck, lint, test and build.
//
// With `--all` it checks every module in `modules/` instead, in the projects
// `fullScaffolds()` plans: modules that conflict land in separate projects. The scheduled
// `modules` workflow runs one project per matrix job, named by `--project=<name>`, and
// reads the names from `--list`. `--modules=a,b` plans the projects for the named modules
// and what they depend on, for a run limited to a few. A module's shipped `*.vitest.ts`
// files reach the project because testing is on, and its `pnpm check` runs them.
//
// The database is Postgres. With `SCAFFOLD_DATABASE_SERVER` set to a connection string
// with CREATEDB rights, `db:setup --server` creates the project's database on that server;
// CI sets it to its `postgres:18` service container. Each run there gets a database of its
// own, and a green run drops it. Unset or empty, `db:setup` starts the project's own
// `compose.yaml` container, so a laptop needs a Docker daemon, and a green run stops that
// container and deletes its volume.
//
// The installs need the npm registry; the CLI steps run offline. The scaffold lands in
// `.dev/scaffold-check/`, and a green run deletes it unless `--keep` is passed. A red run
// keeps it, so the failure can be read in place.
//
// Imports nothing but node: builtins, the smoke script's env helpers and project planner,
// and the e2e script's `DATABASE_URL` writer. Node 24 strips the
// types, so there is no build step; `pnpm typecheck` checks it via tsconfig.scripts.json.

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import {
  fullScaffolds,
  localEnvValue,
  missingEnvKeys,
  readModules,
} from "./release-smoke.ts";
import type { FullScaffold, ModuleEntry } from "./release-smoke.ts";
import { withDatabaseUrl } from "./verify-e2e.ts";

const root = resolve(import.meta.dirname, "..");
const scratch = join(root, ".dev/scaffold-check");
const projectName = "mvp";
const registryDir = join(root, "modules");
const cliBin = join(root, "packages/cli/dist/index.js");

/**
 * The modules an agent's build adds before its first feature: the Validate stage's set and
 * the MVP stage's, as the `saasaloy-build` skill names them, on the Postgres driver and
 * the local providers. `api-keys` and `api-keys-user` are `scale` modules that the build adds with
 * `agent` (plan 0110). `scaffold-check.test.ts` holds this list to the skill. Exported
 * for that test.
 */
export const MVP_MODULES = [
  "database",
  "database-postgres",
  "api",
  "logger",
  "logger-console",
  "validators",
  "shell",
  "auth",
  "app",
  "admin",
  "email",
  "email-console",
  "agent",
  "api-keys",
  "api-keys-user",
] as const;

/**
 * What a run checks by default: `MVP_MODULES` and `ci`, so the files `ci` ships go through a
 * project's lint, typecheck and format. `ci` stays out of `MVP_MODULES`, because the agent
 * benchmark builds its golden base from that list.
 */
export const DEFAULT_MODULES = [...MVP_MODULES, "ci"] as const;

/** The testing mode the build sets, so the module route tests ship and run. */
const TESTING_FLAG = "--testing=tests-after";

const IDENTITY = [
  "-c",
  "user.name=scaffold-check",
  "-c",
  "user.email=scaffold-check@example.test",
] as const;

const EMPTY_COMMIT = [
  "commit",
  "--quiet",
  "--no-verify",
  "--allow-empty",
  "--message=chore(repo): start the scaffold-check branch",
] as const;

/** `add` changes the lockfile, and a runner's `CI=true` makes a plain install frozen. */
const INSTALL = ["install", "--no-frozen-lockfile"] as const;

export interface CheckOptions {
  /** Leave `.dev/scaffold-check/` in place after a green run. */
  keep: boolean;
  /** Check every module in `modules/`, not only `DEFAULT_MODULES`. */
  all: boolean;
  /** Check the named modules and their dependencies, from `--modules=a,b`. */
  modules: string[] | undefined;
  /** Check this one planned project, from `--project=<name>`. */
  project: string | undefined;
  /** Print the planned project names as a JSON array and stop. */
  list: boolean;
  /** Flags and positionals this script does not accept. */
  unknown: string[];
}

/** One project this script scaffolds, and the modules it adds. */
export type Project = FullScaffold;

/**
 * The `db:setup` arguments for a `SCAFFOLD_DATABASE_SERVER` value: `--server` when it names
 * a server, and none when it is unset or empty, so `db:setup` starts the Docker backend.
 * Exported for its own test.
 */
export function dbSetupArgs(server?: string): string[] {
  return server === undefined || server === "" ? [] : ["--server"];
}

/**
 * Point `DATABASE_URL` in `apps/api/.env` at the server, the file `db:setup --server` reads
 * it from. `db:setup` then creates the project's database there and writes its URL over
 * this line, and `pnpm env:setup` keeps it, because the key is checkout-owned.
 */
export async function pointAtServer(
  dir: string,
  server: string
): Promise<void> {
  const file = join(dir, "apps/api/.env");
  const source = existsSync(file) ? await readFile(file, "utf-8") : "";
  await writeFile(file, withDatabaseUrl(source, server));
}

/**
 * The git branch a project on a shared server is checked on. `db:setup` names the database
 * after the branch, so two runs on one server at the same time never share one. Exported
 * for its own test.
 */
export function databaseBranch(): string {
  return `scaffold-${randomBytes(4).toString("hex")}`;
}

/** Split this script's argv. Exported for its own test. */
export function parseArgs(argv: string[]): CheckOptions {
  const options: CheckOptions = {
    all: false,
    keep: false,
    list: false,
    modules: undefined,
    project: undefined,
    unknown: [],
  };
  for (const arg of argv) {
    if (arg === "--keep") {
      options.keep = true;
    } else if (arg === "--all") {
      options.all = true;
    } else if (arg === "--list") {
      options.list = true;
    } else if (arg.startsWith("--modules=")) {
      options.modules = arg
        .slice("--modules=".length)
        .split(",")
        .map((name) => name.trim())
        .filter((name) => name !== "");
    } else if (arg.startsWith("--project=") && arg.length > 10) {
      options.project = arg.slice("--project=".length);
    } else {
      options.unknown.push(arg);
    }
  }
  return options;
}

/**
 * The named modules with every module they depend on. A `requiresOneOf` nothing in the
 * set answers takes its first option, because `add --yes` refuses it unanswered.
 * Exported for its own test.
 */
export function withDependencies(
  registry: readonly ModuleEntry[],
  named: readonly string[]
): ModuleEntry[] {
  const entries = new Map(registry.map((entry) => [entry.name, entry]));
  const unknown = named.filter((name) => !entries.has(name));
  if (unknown.length > 0) {
    throw new StepError(`unknown module(s): ${unknown.join(", ")}`);
  }
  const picked = new Set<string>();
  const visit = (name: string): void => {
    if (picked.has(name)) {
      return;
    }
    picked.add(name);
    for (const dependency of entries.get(name)?.dependsOn ?? []) {
      visit(dependency);
    }
  };
  for (const name of named) {
    visit(name);
  }
  let size = -1;
  while (size !== picked.size) {
    size = picked.size;
    for (const name of picked) {
      const options = entries.get(name)?.requiresOneOf ?? [];
      const first = options[0];
      if (first !== undefined && !options.some((o) => picked.has(o))) {
        visit(first);
      }
    }
  }
  return registry.filter((entry) => picked.has(entry.name));
}

/**
 * The projects a run checks: the one MVP project by default, every module with `--all`,
 * or the named modules with `--modules`, cut to one project by `--project`. Exported for
 * its own test.
 */
export function plannedProjects(
  registry: readonly ModuleEntry[],
  options: Pick<CheckOptions, "all" | "modules" | "project">
): Project[] {
  let projects: Project[];
  if (options.modules !== undefined && options.modules.length > 0) {
    projects = fullScaffolds(withDependencies(registry, options.modules));
  } else if (options.all) {
    projects = fullScaffolds(registry);
  } else {
    projects = [{ modules: [...DEFAULT_MODULES], name: projectName }];
  }
  if (options.project === undefined) {
    return projects;
  }
  const project = projects.find((entry) => entry.name === options.project);
  if (project === undefined) {
    throw new StepError(
      `no planned project is named ${options.project}`,
      `planned: ${projects.map((entry) => entry.name).join(", ")}`
    );
  }
  return [project];
}

function step(message: string): void {
  console.log(`scaffold-check: ${message}`);
}

/** A step that failed: what failed, and the lines that say why. */
export class StepError extends Error {
  readonly detail: string[];

  constructor(message: string, ...detail: string[]) {
    super(message);
    this.name = "StepError";
    this.detail = detail;
  }
}

function fail(message: string, ...detail: string[]): never {
  console.error(`scaffold-check: ${message}`);
  for (const line of detail) {
    console.error(`  ${line}`);
  }
  if (existsSync(scratch)) {
    console.error(
      `scaffold-check: the projects are kept in ${relative(root, scratch)}.`
    );
  }
  process.exit(1);
}

/**
 * Run a command with its output shown, and throw a `StepError` when it fails. `node` runs
 * the locally built CLI.
 */
export function run(
  command: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env
): void {
  step(`${command === "node" ? "saasaloy" : command} ${args.join(" ")}`);
  const result = spawnSync(
    command,
    command === "node" ? [cliBin, ...args] : args,
    { cwd, env, stdio: "inherit" }
  );
  if (result.error) {
    throw new StepError(`${command} could not start`, String(result.error));
  }
  if (result.status !== 0) {
    throw new StepError(
      `${command} ${args.join(" ")} failed`,
      `exit code ${String(result.status)}`
    );
  }
}

/**
 * Write every service's `.env`. `email-console` leaves `EMAIL_PROVIDER` and `EMAIL_FROM`
 * with no default, so the first run names them; each named key gets the local value the
 * build skill's "Fill a key with no default" rule gives, through `saasaloy env --set`.
 */
export async function setupEnv(
  dir: string,
  env: NodeJS.ProcessEnv
): Promise<void> {
  step("pnpm env:setup");
  const first = spawnSync("pnpm", ["env:setup"], {
    cwd: dir,
    encoding: "utf-8",
    env,
  });
  const output = `${first.stdout}\n${first.stderr}`;
  if (first.status === 0) {
    return;
  }
  const keys = missingEnvKeys(output);
  if (keys.length === 0) {
    throw new StepError(
      "pnpm env:setup failed",
      ...output.trim().split("\n").slice(-30)
    );
  }
  const registry = (await readdir(registryDir, { withFileTypes: true }))
    .filter((dirent) => dirent.isDirectory())
    .map((dirent) => dirent.name);
  const sets: string[] = [];
  for (const key of keys) {
    const value = localEnvValue(key, registry);
    if (value === undefined) {
      throw new StepError(
        `pnpm env:setup names ${key}, which has no local value`
      );
    }
    sets.push("--set", `${key}=${value}`);
  }
  run("node", ["env", ...sets], dir, env);
  run("pnpm", ["env:setup"], dir, env);
}

/**
 * Whether the project declares a table. drizzle-kit fails on an empty schema folder, which
 * is what `database` has with no module that adds a table, and a project with no `database`
 * has no `@repo/db` at all. Exported for its own test.
 */
export function hasTables(dir: string): boolean {
  const schema = join(dir, "packages/db/src/schema");
  return (
    existsSync(schema) &&
    readdirSync(schema).some((file) => file.endsWith(".ts"))
  );
}

/** Build the CLI that `run("node", ...)` starts. */
export function buildCli(): void {
  run("pnpm", ["--filter", "saasaloy", "build"], root);
}

/**
 * Steps 2 to 4 short of the database: `saasaloy init <name>` in `parent`, `add` of
 * `modules`, install and `db:generate`. Returns the project's folder.
 */
export function scaffoldProject(
  parent: string,
  name: string,
  env: NodeJS.ProcessEnv,
  modules: readonly string[] = MVP_MODULES
): string {
  const dir = join(parent, name);
  run("node", ["init", name, "--yes", TESTING_FLAG], parent, env);
  run("node", ["add", ...modules, "--yes"], dir, env);
  run("pnpm", INSTALL, dir, env);
  if (hasTables(dir)) {
    run("pnpm", ["--filter", "@repo/db", "db:generate"], dir, env);
  }
  return dir;
}

/** The env every step runs with: the repo's `modules/` as the registry. */
export function registryEnv(
  env: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  return { ...env, SAASALOY_REGISTRY_DIR: registryDir };
}

/**
 * Scaffold one project and run its `pnpm check`. Without a server, each project's
 * `db:setup` starts its own compose container on port 5432, so a green project stops its
 * container before the next one starts.
 */
async function checkProject(
  project: Project,
  env: NodeJS.ProcessEnv,
  keep: boolean
): Promise<void> {
  const started = Date.now();
  const dir = scaffoldProject(scratch, project.name, env, project.modules);
  const server = process.env.SCAFFOLD_DATABASE_SERVER;
  const setupArgs = dbSetupArgs(server);
  const hasDatabase = project.modules.includes("database");
  const usesContainer = hasDatabase && setupArgs.length === 0;
  if (hasDatabase) {
    if (server !== undefined && setupArgs.length > 0) {
      step(
        "pointing DATABASE_URL in apps/api/.env at SCAFFOLD_DATABASE_SERVER"
      );
      await pointAtServer(dir, server);
      run("git", ["switch", "--quiet", "--create", databaseBranch()], dir);
      // `init` makes no commit when git has no identity, as on a CI runner, and `db:setup`
      // cannot read the name of a branch that has no commit.
      run("git", [...IDENTITY, ...EMPTY_COMMIT], dir);
    }
    run("pnpm", ["db:setup", ...setupArgs], dir);
  }
  await setupEnv(dir, env);
  run("pnpm", ["check"], dir);

  if (!keep) {
    if (usesContainer) {
      run("docker", ["compose", "down", "-v"], dir);
    } else if (hasDatabase) {
      run("pnpm", ["db:drop"], dir);
    }
    await rm(dir, { force: true, recursive: true });
  } else if (usesContainer) {
    run("docker", ["compose", "stop"], dir);
    step(
      `the Postgres container of ${project.name} is stopped; \`docker compose down -v\` in ${relative(root, dir)} deletes it.`
    );
  } else if (hasDatabase) {
    step(
      `the database of ${project.name} is kept; \`pnpm db:drop\` in ${relative(root, dir)} drops it.`
    );
  }
  const seconds = Math.round((Date.now() - started) / 1000);
  step(
    `${project.name}: a fresh scaffold with ${String(project.modules.length)} modules${hasDatabase ? " on database-postgres" : ""} passes \`pnpm check\` (${String(seconds)}s).`
  );
}

async function check(options: CheckOptions): Promise<void> {
  const projects = plannedProjects(await readModules(registryDir), options);
  if (options.list) {
    console.log(JSON.stringify(projects.map((project) => project.name)));
    return;
  }
  const env = registryEnv();

  buildCli();

  await rm(scratch, { force: true, recursive: true });
  await mkdir(scratch, { recursive: true });
  for (const project of projects) {
    await checkProject(project, env, options.keep);
  }
  if (!options.keep) {
    await rm(scratch, { force: true, recursive: true });
  }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.unknown.length > 0) {
    fail(
      `unknown argument(s): ${options.unknown.join(", ")}`,
      "usage: pnpm scaffold:check [--keep] [--all | --modules=a,b] [--project=<name>] [--list]"
    );
  }
  try {
    await check(options);
  } catch (error) {
    if (error instanceof StepError) {
      fail(error.message, ...error.detail);
    }
    throw error;
  }
}

// Only when run directly, so the tests and other scripts can import the steps.
if (
  process.argv[1] !== undefined &&
  import.meta.filename === resolve(process.argv[1])
) {
  await main();
}
