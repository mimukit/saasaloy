// The golden base for the selection and wiring stages (issue #431): one project with the
// scaffold check's modules, built with no agent, and a copy of it for each task.
//
//   node scripts/agent-bench/golden.ts [--copies <n>] [--runs <dir>] [--no-build]
//
// The base is `saasaloy init`, `add` of `MVP_MODULES`, install, `db:generate`, `db:setup`,
// `env:setup` and `pnpm check`, the steps of `scripts/scaffold-check.ts`, with the locally
// built CLI and the repo's `modules/` as the registry. It is committed on `main` in the
// project's own git and cached at `<runs>/golden/<hash>/`, where the hash covers the CLI
// build, the base template and `modules/`, so a change to any of the three builds it again.
//
// A run starts one Postgres container on a free localhost port. Each copy checks out its
// own branch, and `db:setup --server` names a non-default branch's database after it, so
// copies on one server never share a database. A copy installs with `--offline` from the
// shared pnpm store and runs every step with the HTTP proxies pointed at a closed port, so
// a step that reaches for the network fails instead of passing on a fetch.
//
// Every git call stops at the runs folder (`GIT_CEILING_DIRECTORIES`), and the runs folder
// must sit outside this repo, as for `scripts/agent-bench.ts`.
//
// Imports node: builtins and the scripts beside it. Node 24 strips the types.

import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  readlinkSync,
} from "node:fs";
import { cp, mkdir, open, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

import {
  MVP_MODULES,
  StepError,
  buildCli,
  pointAtServer,
  registryEnv,
  run,
  scaffoldProject,
  setupEnv,
} from "../scaffold-check.ts";
import { cleanEnv, defaultRuns, isInside } from "./harness.ts";

const root = resolve(import.meta.dirname, "../..");

/** The project's name inside every base and copy. */
export const PROJECT_NAME = "product";

/** The image the base template's `compose.yaml` runs. */
export const POSTGRES_IMAGE = "postgres:18";

/** What the cache key covers, relative to the repo root. */
export const HASH_INPUTS = [
  "packages/cli/dist",
  "packages/cli/templates/base",
  "modules",
] as const;

/** Folders a copy leaves out: each copy installs its own, and a turbo cache would replay. */
export const COPY_SKIP = new Set(["node_modules", ".turbo"]);

/** The file whose presence marks a finished base; a folder without it is rebuilt. */
const MARKER = "golden.json";

const IDENTITY = { name: "saasaloy bench", email: "bench@saasaloy.invalid" };

/** A port nothing listens on, so a proxied request fails at once. */
const DEAD_PROXY = "http://127.0.0.1:9";

/**
 * The gap between the copies' `pnpm check` starts. The web build's Cloudflare Vite plugin
 * probes for a free inspector port from 9229 and binds it later, so two builds in lockstep
 * can both pick 9229 and one fails with EADDRINUSE.
 */
export const CHECK_STAGGER_MS = 20_000;

export interface Server {
  container: string;
  port: number;
  /** A connection string with CREATEDB rights, on the maintenance database. */
  url: string;
}

export interface Base {
  hash: string;
  /** The project folder. */
  dir: string;
  reused: boolean;
}

export interface GoldenOptions {
  copies: number;
  runs: string;
  build: boolean;
  unknown: string[];
}

/** Split this script's argv. */
export function parseGoldenArgs(
  argv: string[],
  runs = defaultRuns()
): GoldenOptions {
  const options: GoldenOptions = {
    copies: 0,
    runs,
    build: true,
    unknown: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--no-build") {
      options.build = false;
    } else if (arg === "--copies" || arg === "--runs") {
      const value = argv[i + 1];
      i++;
      if (value === undefined) {
        options.unknown.push(arg);
      } else if (arg === "--runs") {
        options.runs = resolve(value);
      } else if (/^\d+$/.test(value)) {
        options.copies = Number(value);
      } else {
        options.unknown.push(`${arg} ${value}`);
      }
    } else {
      options.unknown.push(arg);
    }
  }
  return options;
}

/** Every file under `dir`, relative and sorted, with any `node_modules` folder skipped. */
export function listFiles(dir: string): string[] {
  const files: string[] = [];
  const walk = (relative: string): void => {
    const entries = readdirSync(join(dir, relative), { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === "node_modules") {
        continue;
      }
      const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(path);
      } else {
        files.push(path);
      }
    }
  };
  if (existsSync(dir)) {
    walk("");
  }
  return files.toSorted();
}

/**
 * The cache key: SHA-256 over each input folder's file paths and contents, in sorted order,
 * cut to 16 hex characters. A symlink hashes its target path, not what it points at.
 */
export function treeHash(
  base: string,
  inputs: readonly string[] = HASH_INPUTS
): string {
  const hash = createHash("sha256");
  for (const input of inputs) {
    for (const file of listFiles(join(base, input))) {
      const path = join(base, input, file);
      hash.update(`${input}/${file}\0`);
      hash.update(
        lstatSync(path).isSymbolicLink()
          ? readlinkSync(path)
          : readFileSync(path)
      );
      hash.update("\0");
    }
  }
  return hash.digest("hex").slice(0, 16);
}

/** The host port in `docker port` output such as `127.0.0.1:32768`. */
export function parsePort(output: string): number | undefined {
  const match = /:(\d+)\s*$/m.exec(output.trim().split("\n")[0] ?? "");
  return match ? Number(match[1]) : undefined;
}

export function serverUrl(port: number): string {
  return `postgres://postgres:postgres@127.0.0.1:${String(port)}/postgres`;
}

/** The branch a copy checks out, and so the suffix of its database name. */
export function copyBranch(dest: string): string {
  const slug = basename(dest)
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");
  return `bench-${slug || "copy"}`;
}

/** `env` with every package manager offline and every HTTP proxy at a closed port. */
export function offlineEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...env,
    npm_config_offline: "true",
    HTTP_PROXY: DEAD_PROXY,
    HTTPS_PROXY: DEAD_PROXY,
    http_proxy: DEAD_PROXY,
    https_proxy: DEAD_PROXY,
    NO_PROXY: "127.0.0.1,localhost",
    no_proxy: "127.0.0.1,localhost",
  };
}

/**
 * The environment of every base and copy step: no tokens or parent-session variables, git
 * stopped at the runs folder, a fixed author, and the repo's `modules/` as the registry.
 */
export function goldenEnv(
  runs: string,
  env: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  return registryEnv({
    ...cleanEnv(env),
    GIT_CEILING_DIRECTORIES: runs,
    GIT_AUTHOR_NAME: IDENTITY.name,
    GIT_AUTHOR_EMAIL: IDENTITY.email,
    GIT_COMMITTER_NAME: IDENTITY.name,
    GIT_COMMITTER_EMAIL: IDENTITY.email,
  });
}

function say(message: string): void {
  console.log(`golden: ${message}`);
}

function docker(args: string[]): { status: number | null; stdout: string } {
  const result = spawnSync("docker", args, { encoding: "utf-8" });
  return { status: result.status, stdout: result.stdout };
}

/** Start one Postgres container on a free localhost port and wait until it takes TCP. */
export async function startServer(): Promise<Server> {
  const container = `saasaloy-bench-pg-${randomBytes(4).toString("hex")}`;
  const started = docker([
    "run",
    "--detach",
    "--rm",
    "--name",
    container,
    "--env",
    "POSTGRES_PASSWORD=postgres",
    "--publish",
    "127.0.0.1::5432",
    POSTGRES_IMAGE,
  ]);
  if (started.status !== 0) {
    throw new StepError(`docker run ${POSTGRES_IMAGE} failed`);
  }
  const server: Server = { container, port: 0, url: "" };
  stopOnExit(server);
  const port = parsePort(docker(["port", container, "5432/tcp"]).stdout);
  if (port === undefined) {
    stopServer(server);
    throw new StepError(`docker port ${container} named no port`);
  }
  server.port = port;
  server.url = serverUrl(port);
  // The image's first start runs a socket-only server while it initialises, so only a TCP
  // answer means the real one is up.
  for (let tries = 0; tries < 120; tries++) {
    const ready = docker([
      "exec",
      container,
      "pg_isready",
      "--host",
      "127.0.0.1",
      "--username",
      "postgres",
    ]);
    if (ready.status === 0) {
      say(`Postgres ${container} listens on 127.0.0.1:${String(port)}`);
      return server;
    }
    await new Promise((done) => {
      setTimeout(done, 500);
    });
  }
  stopServer(server);
  throw new StepError(`Postgres in ${container} did not start in 60s`);
}

const stopped = new Set<string>();

/** Remove the container and its volume. Safe to call more than once. */
export function stopServer(server: Server): void {
  if (stopped.has(server.container)) {
    return;
  }
  stopped.add(server.container);
  docker(["rm", "--force", "--volumes", server.container]);
  say(`stopped ${server.container}`);
}

/** Stop the container when the process exits or is interrupted. */
function stopOnExit(server: Server): void {
  process.once("exit", () => {
    stopServer(server);
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => {
      stopServer(server);
      // A stage's own handler, registered later, stops the detached agents and servers
      // and exits when they are gone; exiting here first would leave them running.
      if (process.listenerCount(signal) === 0) {
        process.exit(130);
      }
    });
  }
}

/** The cached base for the current inputs, or a new one built on `server`. */
export async function ensureBase(runs: string, server: Server): Promise<Base> {
  const hash = treeHash(root);
  const home = join(runs, "golden", hash);
  const dir = join(home, PROJECT_NAME);
  if (existsSync(join(home, MARKER))) {
    say(`reusing the base ${hash} at ${dir}`);
    return { hash, dir, reused: true };
  }
  say(`building the base ${hash} at ${dir}`);
  const started = Date.now();
  await rm(home, { force: true, recursive: true });
  await mkdir(home, { recursive: true });
  const env = goldenEnv(runs);
  scaffoldProject(home, PROJECT_NAME, env);
  await pointAtServer(dir, server.url);
  run("pnpm", ["db:setup", "--server"], dir, env);
  await setupEnv(dir, env);
  // The build regenerates tracked files such as the router's route tree, so the commit
  // comes after the check and every copy starts on a clean tree.
  run("pnpm", ["check"], dir, env);
  run("git", ["config", "user.name", IDENTITY.name], dir, env);
  run("git", ["config", "user.email", IDENTITY.email], dir, env);
  run("git", ["add", "--all"], dir, env);
  run(
    "git",
    [
      "commit",
      "--quiet",
      "--no-verify",
      "--message",
      "chore(repo): add the golden base modules",
    ],
    dir,
    env
  );
  const seconds = Math.round((Date.now() - started) / 1000);
  await writeFile(
    join(home, MARKER),
    `${JSON.stringify({ hash, modules: MVP_MODULES, seconds }, null, 2)}\n`
  );
  say(`built the base ${hash} in ${String(seconds)}s`);
  return { hash, dir, reused: false };
}

/** Run a command with its output appended to `log`; resolves to its exit code. */
export async function runLogged(
  command: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  log: string
): Promise<number> {
  const file = await open(log, "a");
  await file.write(`$ ${command} ${args.join(" ")}\n`);
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: ["ignore", file.fd, file.fd],
  });
  const code = await new Promise<number>((done) => {
    child.on("error", () => {
      done(127);
    });
    child.on("exit", (exitCode) => {
      done(exitCode ?? 1);
    });
  });
  await file.close();
  return code;
}

/**
 * Make a task's copy of the base at `dest`: the files without `node_modules`, an offline
 * install from the shared store, its own branch and database on `server`, and its env
 * files. Every step's output goes to `<dest>.log`. Throws a `StepError` on a failed step.
 * `branch` defaults to `copyBranch(dest)`; two copies of one case on one server need two.
 */
export async function makeCopy(
  base: Base,
  dest: string,
  options: {
    server: Server;
    runs: string;
    env?: Record<string, string>;
    branch?: string;
  }
): Promise<void> {
  const log = `${dest}.log`;
  const env = { ...offlineEnv(goldenEnv(options.runs)), ...options.env };
  await rm(dest, { force: true, recursive: true });
  await cp(base.dir, dest, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (source) => !COPY_SKIP.has(basename(source)),
  });
  // The base's state block names its database on the server that built it, which is gone.
  await rm(join(dest, "apps/api/.env.db"), { force: true });
  await pointAtServer(dest, options.server.url);
  const steps: [string, string[]][] = [
    ["pnpm", ["install", "--offline", "--frozen-lockfile"]],
    ["git", ["checkout", "--quiet", "-b", options.branch ?? copyBranch(dest)]],
    ["pnpm", ["db:setup", "--server"]],
    ["pnpm", ["env:setup"]],
  ];
  for (const [command, args] of steps) {
    const code = await runLogged(command, args, dest, env, log);
    if (code !== 0) {
      throw new StepError(
        `${command} ${args.join(" ")} failed in ${dest}`,
        `exit code ${String(code)}, see ${log}`
      );
    }
  }
}

/** The databases on `server`, for the report. */
function databases(server: Server): string[] {
  return docker([
    "exec",
    server.container,
    "psql",
    "--username",
    "postgres",
    "--tuples-only",
    "--no-align",
    "--command",
    "select datname from pg_database order by datname",
  ])
    .stdout.split("\n")
    .filter((name) => name.startsWith(`${PROJECT_NAME}_`));
}

async function main(): Promise<number> {
  const options = parseGoldenArgs(process.argv.slice(2));
  if (options.unknown.length > 0) {
    console.error(
      `golden: unknown argument(s): ${options.unknown.join(", ")}\nusage: node scripts/agent-bench/golden.ts [--copies <n>] [--runs <dir>] [--no-build]`
    );
    return 2;
  }
  if (isInside(root, options.runs)) {
    console.error(`golden: --runs ${options.runs} is inside this repo`);
    return 2;
  }
  if (options.build) {
    buildCli();
  }
  const server = await startServer();
  const base = await ensureBase(options.runs, server);
  console.log(`golden: hash ${base.hash}`);
  if (options.copies === 0) {
    stopServer(server);
    return 0;
  }

  const id = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const parent = join(options.runs, `copies-${id}`);
  await mkdir(parent, { recursive: true });
  const dests = Array.from({ length: options.copies }, (_, i) =>
    join(parent, `copy-${String(i + 1)}`)
  );
  let code = 0;
  try {
    let started = Date.now();
    await Promise.all(
      dests.map((dest) => makeCopy(base, dest, { server, runs: options.runs }))
    );
    say(
      `made ${String(dests.length)} copies in ${String(Math.round((Date.now() - started) / 1000))}s`
    );
    say(`databases on the server: ${databases(server).join(", ")}`);

    started = Date.now();
    const env = offlineEnv(goldenEnv(options.runs));
    const codes = await Promise.all(
      dests.map(async (dest, i) => {
        await new Promise((done) => {
          setTimeout(done, i * CHECK_STAGGER_MS);
        });
        return runLogged("pnpm", ["check"], dest, env, `${dest}.check.log`);
      })
    );
    for (const [i, dest] of dests.entries()) {
      say(
        `pnpm check in ${basename(dest)}: exit ${String(codes[i])} (${dest}.check.log)`
      );
    }
    say(
      `checked ${String(dests.length)} copies at once in ${String(Math.round((Date.now() - started) / 1000))}s`
    );
    code = codes.every((c) => c === 0) ? 0 : 1;
  } finally {
    stopServer(server);
    if (code === 0) {
      for (const dest of dests) {
        await rm(dest, { force: true, recursive: true });
      }
      say(`removed the copies; their logs are in ${parent}`);
    } else {
      say(`the copies and their logs are kept in ${parent}`);
    }
  }
  return code;
}

if (
  process.argv[1] !== undefined &&
  import.meta.filename === resolve(process.argv[1])
) {
  try {
    process.exitCode = await main();
  } catch (error) {
    if (!(error instanceof StepError)) {
      throw error;
    }
    console.error(`golden: ${error.message}`);
    for (const line of error.detail) {
      console.error(`  ${line}`);
    }
    process.exitCode = 2;
  }
}
