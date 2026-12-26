// Run the `e2e` module's own suite, for real, inside a freshly scaffolded project.
//
// Most gates in this repo check a file. This one checks that the thing we ship works: it
// scaffolds `.dev/playground`, adds the feature modules and then `e2e`, writes every
// service's `.env`, installs, downloads Chromium, and runs `pnpm e2e`. The apps start and a
// browser takes each journey the modules ship, or the gate is red.
//
// It adds every module a shipped spec needs, so no spec stays uncollected. `--core` adds the
// few that the flows of `admin`, `payment` and `waitlist` need, and leaves out
// `apps/app` and the shop. On a fast box it saves 15 s of 100; a CI runner has fewer cores.
//
// NOT part of `deps:verify`, and it must not become part of it. It downloads a browser and
// takes minutes, so the repo's standing green gate cannot depend on it. Run it by hand,
// `pnpm verify:e2e`, when a journey, the base template or Playwright moves. CI runs `--core` in
// `.github/workflows/e2e.yml` on a path filter, and the whole set every night in `modules.yml`.
//
// The database is Postgres, the only one Saasaloy supports. Locally `db:setup` starts the
// project's own container through `compose.yaml`, so it needs a Docker daemon. To use a server you already run, set
// `E2E_DATABASE_SERVER` to a connection string with CREATEDB rights and
// `E2E_DB_SETUP_ARGS=--server`; CI does that with its service container.
//
// It starts from `pnpm play:reset` and leaves `.dev/playground` scaffolded and installed.
// That is a scratch directory, so anything in it is lost on the next run.
//
// Imports nothing but node: builtins. Node 24 strips the types, so there is no build step;
// `pnpm typecheck` checks it via tsconfig.scripts.json.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";

const root = resolve(import.meta.dirname, "..");
const playground = join(root, ".dev/playground");
const report = join(playground, "packages/e2e/playwright-report/index.html");

/**
 * What `--core` adds, in order: the database driver first, so `database` resolves to it
 * rather than stopping to ask. `e2e` comes after either set, so its `add` writes the specs
 * the other modules ship.
 */
export const CORE_MODULES = [
  "database-postgres",
  "auth",
  "admin",
  "waitlist",
  "payment-console",
] as const;

/**
 * Every module a shipped spec names in a tag, on the local providers.
 * `verify-e2e.test.ts` holds this list to the specs.
 */
export const JOURNEY_MODULES = [
  ...CORE_MODULES,
  "api-keys",
  "api-keys-user",
  "app",
  "auth-phone",
  "command",
  "ecommerce",
  "email-console",
  "feature-flags",
  "file-uploads",
  "kv-memory",
  "payment-manual",
  "queue-memory",
  "sms-console",
  "storage-memory",
  "subscription",
  "subscription-console",
  "teams",
] as const;

function fail(message: string, ...detail: string[]): never {
  console.error(`verify-e2e: ${message}`);
  for (const line of detail) {
    console.error(`  ${line}`);
  }
  if (existsSync(report)) {
    console.error(`  HTML report: ${report}`);
  }
  process.exit(1);
}

function step(message: string): void {
  console.log(`\nverify-e2e: ${message}`);
}

function run(
  command: string,
  args: readonly string[],
  label: string,
  cwd = root
): void {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.error) {
    fail(`${label} could not start`, String(result.error));
  }
  if (result.status !== 0) {
    fail(`${label} failed`, `exit code ${String(result.status)}`);
  }
}

/** The error for an argument other than `--core`: it is a typo, not a request. */
export function argumentError(argv: readonly string[]): string | undefined {
  const unknown = argv.filter((arg) => arg !== "--core");
  return unknown.length === 0
    ? undefined
    : `unknown argument(s) ${unknown.join(", ")}. This command takes --core only.`;
}

/** `E2E_DATABASE_SERVER`, or the project's own container when it is unset or empty. */
export function databaseServer(value?: string): string {
  return value === undefined || value === "" ? CONTAINER_SERVER : value;
}

/**
 * Place the waitlist form on the landing page, the way a project owner would.
 *
 * `saasaloy add waitlist` writes the block and the island and then stops: nothing globs a
 * folder and no command edits `index.astro`, so placing it is a decision the owner makes
 * (the `saasaloy-waitlist` skill's Wire-up section carries these two lines). The spec needs
 * it placed, so do it here rather than teaching the module to edit a file it does not own.
 */
export function placeWaitlistForm(source: string): string | undefined {
  if (source.includes("WaitlistForm")) {
    return source;
  }
  const importAnchor = 'import Layout from "../layouts/Layout.astro";';
  const renderAnchor = "    <Cta siteName={siteName} />";
  if (!source.includes(importAnchor) || !source.includes(renderAnchor)) {
    return undefined;
  }
  return source
    .replace(
      importAnchor,
      `import WaitlistForm from "@web/components/WaitlistForm";\n${importAnchor}`
    )
    .replace(renderAnchor, `${renderAnchor}\n    <WaitlistForm client:load />`);
}

/** The server the project's own `compose.yaml` container answers on. */
export const CONTAINER_SERVER =
  "postgres://postgres:postgres@127.0.0.1:5432/postgres";

/**
 * Give `DATABASE_URL` a value in an env file's text, replacing the line that is there.
 *
 * `database-postgres` leaves the key blank in `packages/env/.env.example`, and
 * `pnpm env:setup` refuses a blank key. A server URL is the honest value before
 * `db:setup` runs: it names no database this project manages, so `db:setup` creates the
 * project's own one and writes its URL over this line. `db:setup --server` creates it on
 * this very server, which is how CI points the run at its service container.
 *
 * The server comes from `E2E_DATABASE_SERVER`, never from `DATABASE_URL`. Every command this
 * script runs inherits its environment, and `db:seed` reads a `DATABASE_URL` there ahead of
 * `apps/api/.env`, so a server URL in it would aim the seed at the maintenance database,
 * which the seed refuses.
 */
export function withDatabaseUrl(source: string, url: string): string {
  return /^DATABASE_URL=.*$/m.test(source)
    ? source.replace(/^DATABASE_URL=.*$/m, `DATABASE_URL=${url}`)
    : `${source.replace(/\n*$/, "\n")}DATABASE_URL=${url}\n`;
}

/**
 * The keys the example leaves blank that a journey reads: the local provider of each
 * capability, and the api's origin, where the browser sends a file under `storage-memory`.
 */
const LOCAL_VALUES = {
  EMAIL_PROVIDER: "console",
  KV_PROVIDER: "memory",
  PAYMENT_PROVIDER: "console",
  QUEUE_PROVIDER: "memory",
  SMS_PROVIDER: "console",
  STORAGE_PROVIDER: "memory",
  STORAGE_PROXY_URL: "http://localhost:4000",
  SUBSCRIPTION_PROVIDER: "console",
};

/** Fill each blank local key an env file names. `payment-manual` takes the shop's orders. */
export function withLocalValues(
  source: string,
  modules: readonly string[]
): string {
  const values: Record<string, string> = {
    ...LOCAL_VALUES,
    ...(modules.includes("payment-manual")
      ? { PAYMENT_PROVIDER: "console,manual" }
      : {}),
  };
  return source.replaceAll(
    /^(?<key>[A-Z_]+)=$/gm,
    (line, key: string) => `${key}=${values[key] ?? ""}`
  );
}

/**
 * Turn on the manual methods the journeys pay with, the way a project owner does:
 * `payment-manual` switches no method on by itself. The shop's journey pays cash on
 * delivery, and the subscription renewal pays by bKash.
 */
export function offerManualMethods(source: string): string | undefined {
  const importAnchor =
    'import { paymentProviders } from "./providers.generated";';
  const listAnchor = "providers: [...paymentProviders]";
  if (!source.includes(importAnchor) || !source.includes(listAnchor)) {
    return undefined;
  }
  return source
    .replace(
      importAnchor,
      `import { manual } from "./providers/manual";\n${importAnchor}`
    )
    .replace(
      listAnchor,
      'providers: [manual({ methods: { bkash: { account: "01712345678", kind: "personal" }, cod: {} } }), ...paymentProviders]'
    );
}

/**
 * Add a plan the subscriber renews by hand, for the renewal journey. Its trial ends inside
 * the renewal window, so the Renewal card offers the payment at once.
 */
export function sellPlanByHand(source: string): string | undefined {
  const end = source.lastIndexOf("]);");
  if (!source.includes("definePlans([") || end === -1) {
    return undefined;
  }
  return `${source.slice(0, end)}  {
    id: "by-hand",
    name: "By hand",
    price: { monthly: { amount: 49_900, currency: "BDT" } },
    renewal: "payment",
    trialDays: 3,
  },
${source.slice(end)}`;
}

/** The specs in `modules/` that a project with `modules` and `e2e` holds. */
export function expectedSpecs(modules: readonly string[]): string[] {
  return ["e2e", ...modules].flatMap((name) => {
    const folder = name === "e2e" ? "files/specs" : "files/e2e/specs";
    const dir = join(root, "modules", name, folder);
    return existsSync(dir)
      ? readdirSync(dir).filter((file) => file.endsWith(".spec.ts"))
      : [];
  });
}

/** Rewrite one file of the playground, or stop when its anchors are gone. */
function wire(
  path: string,
  what: string,
  change: (source: string) => string | undefined
): void {
  step(what);
  const file = join(playground, path);
  const changed = change(readFileSync(file, "utf-8"));
  if (changed === undefined) {
    fail(
      `could not finish: ${what}`,
      `An anchor is missing from ${file}. The file changed shape; update this script.`
    );
  }
  writeFileSync(file, changed);
}

function main(): void {
  const error = argumentError(process.argv.slice(2));
  if (error !== undefined) {
    fail(error);
  }

  // `play:reset`, not `play:init`: `init --force` writes over the old playground and keeps
  // its `saasaloy.json`, so modules the last run installed would still be recorded there.
  step("scaffolding a clean .dev/playground (play:reset builds the CLI first)");
  run("pnpm", ["run", "play:reset"], "play:reset");

  // The playground sits inside this repo, which gitignores `/.dev/`. Without its own git
  // directory oxlint walks up, finds that rule and lints nothing, and `db:setup` would name a
  // database after THIS repo's branch. `saasaloy init` makes one; this is the fallback.
  if (!existsSync(join(playground, ".git"))) {
    step("giving the playground its own git directory");
    run("git", ["init", "-q", "."], "git init", playground);
  }

  if (process.env.CI !== "true") {
    step("switching the playground to its local E2E branch");
    run("git", ["switch", "-c", "verify-e2e"], "git switch", playground);
  }

  // Through the shim `play:init` copied in: it points the CLI at THIS worktree's `modules/`
  // rather than the published registry, which is the only way an unreleased module gets
  // tested. `e2e` goes last on its own, because its `add` has to write every spec the
  // modules before it hold back.
  const modules: readonly string[] = process.argv.includes("--core")
    ? CORE_MODULES
    : JOURNEY_MODULES;
  for (const names of [modules, ["e2e"]]) {
    step(`adding ${names.join(", ")}`);
    run(
      "./saasaloy",
      ["add", ...names, "--yes"],
      `saasaloy add ${names.join(" ")}`,
      playground
    );
  }
  const written = new Set(
    readdirSync(join(playground, "packages/e2e/specs")).filter((file) =>
      file.endsWith(".spec.ts")
    )
  );
  const missing = expectedSpecs(modules).filter((file) => !written.has(file));
  if (missing.length > 0) {
    fail("`add e2e` did not write every spec", ...missing);
  }

  wire(
    "apps/web/src/pages/index.astro",
    "placing the waitlist form on the landing page",
    placeWaitlistForm
  );
  if (modules.includes("payment-manual")) {
    wire(
      "packages/payment/src/index.ts",
      "turning the manual payment methods on",
      offerManualMethods
    );
  }

  if (modules.includes("subscription")) {
    wire(
      "packages/subscription/src/plans.ts",
      "adding a plan the subscriber renews by hand",
      sellPlanByHand
    );
  }

  // `saasaloy env` would prompt for every key; the local defaults in the example are what a
  // development run needs, so copy them, the way the a11y job does.
  step("writing every service's .env from packages/env/.env.example");
  const values = join(playground, "packages/env/.env");
  const example = readFileSync(
    join(playground, "packages/env/.env.example"),
    "utf-8"
  );
  writeFileSync(
    values,
    withLocalValues(
      withDatabaseUrl(example, databaseServer(process.env.E2E_DATABASE_SERVER)),
      modules
    )
  );
  // `--no-frozen-lockfile`, because pnpm freezes the lockfile by default when `CI` is set. The
  // lockfile `play:init` wrote predates the workspaces `saasaloy add` just made, such as
  // `apps/admin`, so a frozen install refuses it.
  run("pnpm", ["install", "--no-frozen-lockfile"], "pnpm install", playground);
  run("pnpm", ["run", "env:setup"], "env:setup", playground);

  // `play:reset` threw the old playground away, but not the database it made: that lives on
  // the Postgres server, and a fresh `db:generate` names its migration differently, so the
  // new run would fail creating tables the old one left. Adopt the database while there is
  // no migration to apply, then drop it through the project's own guarded `db:drop`. The
  // drop also removes `DATABASE_URL` from `apps/api/.env`, so `env:setup` puts the server
  // URL back for the suite's own `db:setup`.
  //
  // The docker backend's container is named after the playground directory, so every
  // worktree's playground on one machine shares it, and this drop reaches whatever another
  // worktree's playground left there. Point `E2E_DATABASE_SERVER` at a server of your own
  // when that matters.
  step("dropping any database a previous playground left on the server");
  const setupArgs = (process.env.E2E_DB_SETUP_ARGS ?? "")
    .split(" ")
    .filter(Boolean);
  run("pnpm", ["run", "db:setup", ...setupArgs], "db:setup", playground);
  run("pnpm", ["run", "db:drop"], "db:drop", playground);
  run("pnpm", ["run", "env:setup"], "env:setup", playground);

  // A generated project ships schema files and no migrations: `db:generate` is a decision a
  // project owner makes, so no module runs it for them. The suite needs the tables, so do
  // here what that owner would do first.
  step("generating the migrations");
  run(
    "pnpm",
    ["--filter", "@repo/db", "db:generate"],
    "db:generate",
    playground
  );

  step("downloading Chromium");
  run("pnpm", ["run", "e2e:install"], "e2e:install", playground);

  // Prove the template's own oxlint override reaches the suite. The vitest preset's file
  // glob claims a `*.spec.ts`, and those specs call an API that comes from `@playwright/test`,
  // so without the override a project owner's first `pnpm lint` is red on files they did not
  // write.
  step("linting and typechecking packages/e2e in the project");
  run(
    "pnpm",
    [
      "exec",
      "oxlint",
      "-c",
      "oxlint.config.mjs",
      "--deny-warnings",
      "packages/e2e",
    ],
    "oxlint over packages/e2e",
    playground
  );
  run(
    "pnpm",
    ["--filter", "@repo/e2e", "typecheck"],
    "typecheck of packages/e2e",
    playground
  );

  step("running the suite");
  run("pnpm", ["run", "e2e"], "pnpm e2e", playground);

  console.log("\nverify-e2e: the suite passed.");
}

// Only when run directly, so the test can import the pure functions above.
if (
  process.argv[1] !== undefined &&
  import.meta.filename === resolve(process.argv[1])
) {
  main();
}
