import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

// What the suite needs to know about the project it is testing: which modules are
// installed, which apps therefore exist, and on which port each one answers.
//
// The ports come from `.devports.json` at the repo root when `pnpm dev:ports` wrote one, so
// a run in a linked worktree drives that worktree's own servers. With no record, each app
// answers on its pinned port on localhost.
//
// Everything here reads `saasaloy.json`, the file `saasaloy add` maintains. Nothing is
// inferred from a directory listing: a half-removed workspace would still be on disk, and
// a suite that trusts the filesystem would start an app the project no longer has.
//
// This file is `packages/e2e/lib/project.ts`, so the repo root is three levels up.

/** The repo root, resolved from this workspace rather than from the shell's cwd. */
export const ROOT = path.resolve(import.meta.dirname, "../../..");

/** The shape `saasaloy.json` carries. Only the field this suite reads is declared. */
interface SaasaloyConfig {
  /** Every module `saasaloy add` installed, by descriptor name. */
  installed: string[];
}

/**
 * Every tag a spec in this suite may carry, each one the name of a module directory in the
 * registry. `playwright.config.ts` turns the ones that are not installed into `grepInvert`,
 * so a spec for an absent module is never collected — never collected, not skipped, because
 * a skip on a 404 turns a broken route into a green run.
 *
 * Add the tag here when you add a spec that needs a module. The tool repo's
 * `scripts/e2e-tags.test.ts` asserts every name below is a real module, so a rename in the
 * registry fails that test instead of silently disabling a flow.
 *
 * The base app (`web`) is deliberately absent. It is always present, so a tag naming it
 * could never gate anything, and keeping the vocabulary to module names is what lets the
 * guard test be exact.
 */
export const SPEC_TAGS = [
  "api",
  "admin",
  "api-keys-user",
  "app",
  "auth",
  "auth-phone",
  "command",
  "ecommerce",
  "feature-flags",
  "file-uploads",
  "payment-manual",
  "queue-memory",
  "sms-console",
  "storage",
  "subscription",
  "subscription-console",
  "teams",
  "waitlist",
] as const;

export type SpecTag = (typeof SPEC_TAGS)[number];

/** Each app's pinned dev port. These match the port map in the project's `AGENTS.md`. */
export const PINNED_PORTS = {
  web: 3000,
  admin: 3001,
  app: 3002,
  api: 4000,
} as const;

export type App = keyof typeof PINNED_PORTS;

/**
 * The host and each app's port, from the text of `.devports.json`, or the pinned ports on
 * localhost when there is none. A record that does not parse throws rather than falling
 * back: the pinned ports may belong to another checkout's servers, and a suite that
 * attached to them would test the wrong code.
 */
export function portsFrom(text?: string): {
  host: string;
  ports: Record<App, number>;
} {
  if (text === undefined) {
    return { host: "localhost", ports: { ...PINNED_PORTS } };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(
      ".devports.json is not valid JSON. Run pnpm dev:ports to write it again.",
      { cause: error }
    );
  }
  const record = (
    typeof parsed === "object" && parsed !== null ? parsed : {}
  ) as {
    host?: unknown;
    services?: Record<string, unknown>;
  };
  const ports = { ...PINNED_PORTS } as Record<App, number>;
  for (const app of Object.keys(PINNED_PORTS) as App[]) {
    const port = record.services?.[app];
    if (typeof port === "number") {
      ports[app] = port;
    }
  }
  return {
    host: typeof record.host === "string" ? record.host : "localhost",
    ports,
  };
}

/** How the suite starts each app: its dev server, or its build and then its preview. */
export type ServeMode = "dev" | "built";

/**
 * The serve mode for this run, from `E2E_SERVE`. Unset, it is `built` on CI and `dev`
 * elsewhere: a CI runner has a memory limit that the dev servers' module graphs exceed,
 * and a local run keeps the fast loop. Any other value throws, so a typo cannot quietly
 * run the mode the developer did not ask for.
 */
export function serveMode(env: { E2E_SERVE?: string; CI?: string }): ServeMode {
  const value = env.E2E_SERVE;
  if (value === undefined || value === "") {
    return env.CI ? "built" : "dev";
  }
  if (value === "dev" || value === "built") {
    return value;
  }
  throw new Error(
    `E2E_SERVE is "${value}". Set it to dev or built, or leave it unset.`
  );
}

/**
 * The environment `prepare.ts` runs the project's own commands with. On CI it holds no
 * `DATABASE_URL`: a job sets that to a Postgres server, `db:seed` reads it ahead of
 * `apps/api/.env`, and the seed belongs in the database `db:setup` just wrote there.
 */
export function projectEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (env.CI !== "true") {
    return env;
  }
  const { DATABASE_URL: _server, ...rest } = env;
  return rest;
}

/** This run's serve mode. */
export const SERVE: ServeMode = serveMode(process.env);

const DEV_PORTS_FILE = path.resolve(ROOT, ".devports.json");

const devPorts = portsFrom(
  existsSync(DEV_PORTS_FILE) ? readFileSync(DEV_PORTS_FILE, "utf-8") : undefined
);

/** Each app's dev port in this checkout. */
export const PORTS: Readonly<Record<App, number>> = devPorts.ports;

/** Each app's origin, on the host `pnpm dev:ports` wrote the origins for. */
export const URLS: Readonly<Record<App, string>> = {
  web: `http://${devPorts.host}:${PORTS.web}`,
  admin: `http://${devPorts.host}:${PORTS.admin}`,
  app: `http://${devPorts.host}:${PORTS.app}`,
  api: `http://${devPorts.host}:${PORTS.api}`,
};

/**
 * The api dev server's output for this run. `playwright.config.ts` writes it, through
 * `lib/tee-log.ts`, whenever it starts the api itself. A spec runs in a worker process and
 * cannot read the `webServer` pipe, so a spec that needs what the api printed (such as a
 * code the console SMS provider wrote) reads this file. `logs/` is gitignored.
 */
export const API_LOG = path.resolve(import.meta.dirname, "../logs/api.log");

/**
 * `saasaloy.json`, read from the repo root.
 *
 * An unreadable or malformed file throws. It must not degrade to "nothing installed": that
 * reading would build a `webServer` list without the api and a `grepInvert` that
 * uncollects every spec, and the run would end green having tested nothing.
 */
export function readConfig(): SaasaloyConfig {
  const file = path.resolve(ROOT, "saasaloy.json");
  let raw: string;
  try {
    raw = readFileSync(file, "utf-8");
  } catch (error) {
    throw new Error(
      `Could not read ${file}. The e2e suite reads it to decide which apps to start and which specs to collect.`,
      { cause: error }
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch (error) {
    throw new Error(`${file} is not valid JSON.`, { cause: error });
  }

  const installed =
    typeof parsed === "object" && parsed !== null && "installed" in parsed
      ? parsed.installed
      : undefined;
  if (
    !Array.isArray(installed) ||
    !installed.every((name) => typeof name === "string")
  ) {
    throw new TypeError(`${file} has no "installed" array of module names.`);
  }
  return { installed };
}

/** True when `saasaloy add` installed the named module. */
export function hasModule(config: SaasaloyConfig, name: string): boolean {
  return config.installed.includes(name);
}

/** The apps this project actually holds, in the order Playwright should start them. */
export function installedApps(config: SaasaloyConfig): App[] {
  const apps: App[] = [];
  if (hasModule(config, "api")) {
    apps.push("api");
  }
  // The base app. `saasaloy init` always scaffolds it, so it is never in `installed`.
  apps.push("web");
  if (hasModule(config, "admin")) {
    apps.push("admin");
  }
  if (hasModule(config, "app")) {
    apps.push("app");
  }
  return apps;
}

/**
 * The URL Playwright polls to decide an app has started.
 *
 * It is not the app's origin for `api`. Playwright reads any status at or above 400 as "not
 * ready", and the api Worker answers `GET /` with its 404 envelope — no route is mounted
 * there, on purpose — so waiting on the origin would time out on a Worker that is running
 * perfectly. `/health` is the route `api` ships for exactly this question.
 */
export const READY: Record<App, string> = {
  web: URLS.web,
  admin: URLS.admin,
  app: URLS.app,
  api: `${URLS.api}/health`,
};

/**
 * The account the admin specs sign in as. It is a seed row, not a fixture this suite
 * creates: the `auth` module's seed slices write it, and `prepare.ts` runs `pnpm db:seed`
 * before every run, which upserts it back to these values. Change it only together with
 * `packages/db/src/seed/slices/users.ts` and `accounts.ts`.
 */
export const SEED_ADMIN = {
  email: "superadmin@example.test",
  password: "saasaloy-dev-password",
} as const;

/**
 * The customer the app specs sign in as, the `member` row of the same seed slices. It is a
 * plain user with no admin role, so it opens `apps/app` and is refused by admin. Change it
 * only together with `packages/db/src/seed/slices/users.ts` and `accounts.ts`.
 */
export const SEED_MEMBER = {
  email: "member@example.test",
  password: SEED_ADMIN.password,
} as const;
