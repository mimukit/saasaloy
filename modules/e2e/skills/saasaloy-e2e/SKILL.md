---
name: saasaloy-e2e
description: Write and run the project's Playwright end-to-end flows in packages/e2e (@repo/e2e). Use when adding a browser flow, gating a spec on an installed module, debugging a red e2e run, signing a spec in as the seeded admin, or installing the browser.
---

# saasaloy-e2e

`packages/e2e` holds the project's browser suite. It starts the apps, drives them with headless Chromium, and stops every process it started. It is the only workspace in the repo that Playwright reads, and `pnpm test` (Vitest) never collects a file from it: the root `vitest.config.ts` leaves `packages/e2e` out.

## The two commands

```sh
pnpm e2e:install    # download Chromium, once per machine
pnpm e2e            # migrate and seed the database, start the apps, run the flows
```

`pnpm e2e:install` is not a `postinstall`. Downloading ~150MB on every `pnpm install` in every checkout is a cost a project should opt into, so the browser is missing until you ask for it, and `pnpm e2e` fails with that exact command in the message when it is.

`pnpm e2e:ui` opens Playwright's watch UI. It needs a desktop, so it is useless on a headless box; `pnpm e2e` is the headless path and needs nothing.

Before the first run, every app needs its `.env`. Run `saasaloy env` (or copy `packages/env/.env.example` to `packages/env/.env`; the local defaults are enough), then `pnpm env:setup`. `pnpm e2e` names the missing file and that command when one is absent.

## What one run does, in order

1. `prepare.ts` checks Chromium is downloaded and every app it will start has its `.env`.
2. When `database` is installed, `prepare.ts` runs `pnpm db:setup`, then `pnpm db:seed`.
3. Playwright starts each installed app in the [serve mode](#dev-servers-or-built-apps) and waits for each to answer.
4. The specs run, one at a time.
5. `global-teardown.ts` runs `pnpm db:drop`, **on CI only**.

Steps 1 and 2 are a script rather than a `globalSetup` hook because of step 3. The api Worker reads `apps/api/.env` when it boots, so a `DATABASE_URL` written after the server started is a value it never sees.

## Dev servers or built apps

`E2E_SERVE` picks how Playwright starts each app. `serveMode` in `lib/project.ts` reads it.

| `E2E_SERVE` | Each app runs | Default when unset |
| --- | --- | --- |
| `dev` | its `dev` script | off CI |
| `built` | `pnpm turbo run build --filter=@repo/<app> --only`, then its `preview` script | on CI (`CI` is set) |

Any other value fails the run when the config loads and names the two values.

Built mode tests the code that ships, and it uses much less memory. On one project with 32 specs, the dev servers peaked at 5.6 GB and the built apps at 3.5 GB, and the built run was faster. Use it on a CI runner with a memory limit, and before a release. Dev mode is the fast local loop: no build before the first spec, and it can reuse a `pnpm dev` that is already running.

In built mode:

- The build goes through turbo, so a second run on the same sources and env files is a cache hit. The suite does not reuse a build that `pnpm build` made, because its `--only` flag gives the build another cache key. The turbo `build` task hashes each workspace's `.env`, `.env.local` and every `PUBLIC_*` variable, so a changed origin rebuilds the app.
- Playwright waits up to 300 seconds for each app, because the build runs first. Dev mode waits 120 seconds.
- Playwright never reuses a running server. Stop `pnpm dev` before a built run, or Playwright fails because the port is already used.
- `vite preview` and `astro preview` serve on the app's dev port, so the origins `pnpm dev:ports` wrote still match.
- The `preview` scripts listen on every interface, like the `dev` scripts, so a run on a `pnpm dev:ports --host <host>` record works. Use an IP address for `<host>`, such as `10.211.0.2`. Vite refuses a host name it does not know, such as `devaloy-metal`, with 403 "Blocked request" in dev and built mode alike, until `server.allowedHosts` in the app's `vite.config.ts` lists it.

```sh
E2E_SERVE=built pnpm e2e    # build every app, then serve the builds
E2E_SERVE=dev pnpm e2e      # dev servers, also on CI
```

## Ports

| App | Port | Started when |
| --- | --- | --- |
| `apps/api` | 4000 | `api` is installed |
| `apps/web` | 3000 | always, it is the base app |
| `apps/admin` | 3001 | `admin` is installed |
| `apps/app` | 3002 | `app` is installed |

These are the project's pinned dev ports, the same ones in `AGENTS.md`. `lib/project.ts` reads `.devports.json` at the repository root when `pnpm dev:ports` wrote one, and takes the host and each app's port from it, so a linked worktree tests its own servers. With no record it uses these pinned ports on `localhost`, and a record that does not parse fails the run. Off CI in dev mode, Playwright can reuse running app servers. For projects with a database, Playwright starts a fresh API so it reads the checked database URL. Stop any API server on the test port before you run the suite. On CI, Playwright starts every server.

Playwright waits on the api's `/health` (`http://localhost:4000/health` in the main checkout), not on its origin. The Worker answers `GET /` with a 404 envelope, and Playwright reads any status at or above 400 as "not ready".

## The api log

Whenever the suite starts the api, it also writes the api's output to `packages/e2e/logs/api.log`, `API_LOG` in `lib/project.ts`. A spec runs in a worker process and cannot read the `webServer` pipe, so a spec that needs what the api printed reads this file. `auth-phone`'s journey reads the codes the console SMS provider prints there. Issue #303 (the e2e database guard and its CI recipe) builds on the same file and on `auth-phone`'s code reader, so keep the path and the file name as they are.

`lib/tee-log.ts` does the copy: `node lib/tee-log.ts <log file> <command...>` runs the command and writes its output to the file and to the terminal. A shell `2>&1 | tee` does the same on macOS and Linux, but `tee` is not on Windows. The file starts empty on each run. `logs/` is gitignored in `packages/e2e/.gitignore`, and `pnpm --filter @repo/e2e clean` removes it.

A reused api writes no log, because the suite did not start it. For a local project without a database, you can start your own API server through the same script from the repo root:

```sh
node packages/e2e/lib/tee-log.ts packages/e2e/logs/api.log pnpm --filter @repo/api dev
```

## Adding a flow

1. Write `specs/<name>.spec.ts`.
2. Wrap it in a `test.describe` that declares the modules it needs as tags.
3. Add any new tag to `SPEC_TAGS` in `lib/project.ts`.

A module can ship a flow of its own into this suite: a `files[]` row targets `@e2e/specs/<name>.spec.ts` under `"when": { "installed": ["e2e"] }`, and its helpers go to `@e2e/lib/`. `auth-phone` is the worked example. A feature's spec lives with the feature, and only a flow that needs no feature, such as `health`, lives in `e2e`. The tool repo's `scripts/e2e-tags.test.ts` reads those specs too.

```ts
import { expect, test } from "@playwright/test";

import { URLS } from "../lib/project.ts";

test.describe("api health", { tag: ["@api"] }, () => {
  test("the api answers", async ({ request }) => {
    const response = await request.get(`${URLS.api}/health`);
    expect(response.status()).toBe(200);
  });
});
```

Four rules, each one load-bearing:

- **A tag is a module name, and nothing else.** `playwright.config.ts` turns every tag in `SPEC_TAGS` whose module is absent into `grepInvert`, so the spec is never collected. A tag that names no module is never in `installed`, so its spec would never run anywhere and the suite would still report green.
- **A spec that opens a page carries one axe assertion.** Call `await expectAccessible(page)` from `lib/axe.ts` when the screen shows its data. It fails on a serious or critical WCAG 2.1 AA finding.
- **Sign in with `signInAdmin(page)`** from `lib/session.ts` when the login screen is not what the spec tests.
- **Never skip on a missing route.** A `test.skip()` when a page 404s turns a broken route into a green run, which is the exact failure this suite exists to catch. Gate on the tag, which is decided before anything runs.
- **Wait for the island before you type.** A form on `apps/web` is a React island on a static Astro page. A value typed before hydration is thrown away when React mounts the controlled input, and the form then submits an empty value. Astro marks an island `<astro-island ssr>` until it hydrates, so wait for the island that holds your field to lose it: `await expect(page.locator("astro-island[ssr]").filter({ has: field })).toHaveCount(0)`. `waitlist.spec.ts` is the worked example.
- **Imports carry the `.ts` extension.** `prepare.ts` runs under `node`, whose type stripping resolves the real file, so the whole workspace keeps one import style.

## The seeded admin and the rows a spec writes

The admin specs sign in as `superadmin@example.test` with the password `saasaloy-dev-password`, `SEED_ADMIN` in `lib/project.ts`. A spec on `apps/app` signs in as the seeded customer `member@example.test` with the same password, `SEED_MEMBER`. The suite creates no account of its own. The `auth` module's seed slices write that user, and `pnpm db:seed` upserts it back to its slice values before every run, so a password changed by hand is reset and the account is always a superadmin. Change `SEED_ADMIN` only together with `packages/db/src/seed/slices/users.ts` and `accounts.ts`.

A spec that needs a signed-in admin but is not about the login screen signs in at the start of the test through the same form `admin-login.spec.ts` drives. `admin-login.spec.ts` itself starts from no cookie on purpose: a login flow that starts from a saved session tests the session.

Every **other** row a spec writes is unique, with `uniqueEmail()` from `lib/fixtures.ts`. There is no cleanup step, on purpose: a teardown that deletes rows does not run when a run crashes, so the next run starts poisoned and the failure looks like a real bug a day later. A unique row cannot collide with anything.

## The flows that ship

| Spec | Tags | What it proves |
| --- | --- | --- |
| `health.spec.ts` | `@api` | The Worker started and `GET /health` answers the documented body. The floor. |
| `waitlist.spec.ts` | `@waitlist` | Shipped by `waitlist`. A real browser fills the real form on `apps/web`, the island posts, and the route answers 201. |
| `admin-login.spec.ts` | `@admin` `@auth` | Shipped by `admin`. The login form signs the seeded admin in, the guard redirects, and `GET /admin/users` answers 200. |
| `admin-unauthenticated.spec.ts` | `@admin` `@auth` | Shipped by `admin`. The same guarded route answers 401 with the api's error envelope when nobody is signed in. |
| `auth-session.spec.ts` | `@auth` `@app` | Shipped by `auth`. An account signs up, signs out, is refused with a wrong password, and signs in again. |
| `teams-invite.spec.ts` | `@teams` `@admin` `@auth` | Shipped by `teams`. An owner makes an organization and an invitation, and the invited person accepts and shows up as a member. |
| `api-keys-journey.spec.ts` | `@api-keys-user` `@file-uploads` `@app` `@auth` | Shipped by `api-keys-user`. A user makes a key, the api knows it, and a revoke ends it. |
| `subscription-checkout.spec.ts` | `@subscription` `@subscription-console` `@queue-memory` `@admin` `@auth` | Shipped by `subscription`. An account with no subscription buys a plan through the console provider. |
| `subscription-renewal.spec.ts` | `@subscription` `@subscription-console` `@queue-memory` `@payment-manual` `@admin` `@auth` | Shipped by `subscription`. A subscriber renews by bKash, staff confirm, and the paid date moves one month. |
| `storage-upload.spec.ts` | `@storage` `@file-uploads` `@admin` `@auth` | Shipped by `storage`. A file goes up, comes back whole and is deleted. |
| `feature-flags-toggle.spec.ts` | `@feature-flags` `@admin` `@auth` | Shipped by `feature-flags`. An admin flips a flag and it stays flipped. |
| `auth-phone-journey.spec.ts` | `@app` `@auth-phone` `@sms-console` | Shipped by `auth-phone`. A new number signs up with the SMS code, sets a password, signs in, and resets the password with a code, on `apps/app`. |
| `command-keyboard.spec.ts` | `@command` with `@admin` `@auth`, or with `@app` `@auth` | Shipped by `command`. In admin and in app, Mod+K opens and closes the palette, every sidebar row is reached through its "Go to" row and through its `G` sequence when it has one, and the `?` sheet lists every keyed palette row. Admin also walks the users table with J and K, opens a row with Enter and closes it with Escape. The app half signs in as `SEED_MEMBER`. |

`admin-unauthenticated.spec.ts` is its own flow rather than a second assertion, because the admin SPA's guard runs in the browser and would hide a server that stopped checking.

**`storage-upload.spec.ts` needs `STORAGE_PROXY_URL`** in `apps/api/.env` under `storage-memory`: the api's origin, `http://localhost:4000` on the pinned ports. **`subscription-checkout.spec.ts` needs `SUBSCRIPTION_APP_URL`** when the admin does not answer on `http://localhost:3001`, as in a linked worktree. **`subscription-renewal.spec.ts` needs a plan** with `renewal: "payment"` and a trial of 7 days or less, and skips without one, because such a project has no Renewal card. With one, it needs bKash on in `payment-manual`; its header shows both.

**`waitlist.spec.ts` needs the form on a page.** `saasaloy add waitlist` writes the block and the island and then stops; the `saasaloy-waitlist` skill's Wire-up section has the two lines that place it. The spec says so in its failure message rather than skipping.

## When a run is red

- The failing step is on **stdout**. The `list` reporter runs first for exactly that reason, so a headless box needs nothing else.
- `playwright-report/` holds the HTML report. Open it with `pnpm --filter @repo/e2e exec playwright show-report`.
- `test-results/` holds a screenshot of every failure, a video of it, and a trace of the first retry. Open a trace with `pnpm --filter @repo/e2e exec playwright show-trace <path>`.
- Both directories are gitignored, and `pnpm --filter @repo/e2e clean` removes them.

Three failures have a fix rather than a bug behind them:

- *"Chromium is not installed"*: run `pnpm e2e:install`. On a bare CI image the system libraries are missing too: `pnpm --filter @repo/e2e exec playwright install --with-deps chromium`, which needs root and is never run for a developer.
- *"apps/api/.env does not exist"*: run `pnpm env:setup`.
- *"pnpm db:seed failed"* with a refusal about the database: the seed writes only to this project's own development database. Run `pnpm db:setup` and read what it prints.

## The database

The suite uses the project's own `db:setup`, `db:seed` and `db:drop`. For a local run with Postgres, it rejects `main`, `master` and a detached HEAD before setup. After setup, it checks that the API and seed URLs point to the current branch database before it starts the seed. With `CI=true`, it skips these E2E checks. Both setup and seed carry the guard: `db:setup` refuses a `DATABASE_URL` its state block does not vouch for, and `db:seed` refuses `NODE_ENV=production` and any database that is not this project's own, before it connects.

The database is dropped **on CI only**. Locally it is kept, because a drop means a full migration on the next run for no safety gained. Run `pnpm db:drop` yourself for a clean slate.

`E2E_DB_SETUP_ARGS` passes extra flags to `db:setup`. It exists for a CI runner with a Postgres service container, which sets it to `--server` so `db:setup` creates the project's database on the server `DATABASE_URL` in `apps/api/.env` names. A developer leaves it unset.

## CI

With the `ci` module installed, the `ci` workflow runs this suite. This module then adds two root scripts, in either install order: `ci:prepare:e2e`, which writes the env files and installs Chromium with its system libraries, and `ci:e2e`, which runs `pnpm e2e` as the last step. The `saasaloy-ci` skill explains both.

With `CI=true`, `prepare.ts` runs `pnpm db:setup` and `pnpm db:seed` without the job's `DATABASE_URL`. A job sets that key to a Postgres server, and `db:seed` reads it ahead of the project's own URL in `apps/api/.env`.

A project with its own workflow runs the same steps: install, `pnpm env:setup`, `pnpm e2e:install --with-deps`, then `pnpm e2e` with `CI=true`.

## What this suite is not

No visual regression, no accessibility assertions, no performance budget, no load or contract testing. One browser engine, Chromium. Nothing runs against a deployed preview or production: every flow drives a dev server or a local build on localhost with a development database.

## Next

Run `saasaloy-testing` to decide which other tests a change needs.
