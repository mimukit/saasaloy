---
name: saasaloy-ci
description: Runbook for the ci module — the static GitHub Actions workflow at .github/workflows/ci.yml, the root ci:prepare script with ci:prepare:env and its ci:prepare:<module> steps, the build step, the optional ci:e2e step, and the deploy CI gate in packages/tooling/src/deploy.config.ts. Use when CI fails, when a CI build fails naming an unset key, when a change needs a service or a tool ready before lint, typecheck, test and build run in CI, when adding a CI step for a module, or when turning the deploy CI gate off.
---

# ci — the GitHub Actions gate

`ci` gives the project one workflow, `.github/workflows/ci.yml`, that runs on every push to `main` and on every pull request. It installs five things:

| What | Where it lands |
| --- | --- |
| the workflow | `.github/workflows/ci.yml` |
| `ci:prepare` | root `package.json` script (patch) |
| the script `ci:prepare` runs | `packages/tooling/src/ci-prepare.ts` |
| `ci:prepare:env` | root `package.json` script (patch) |
| `ciWorkflow: "ci.yml"` | `packages/tooling/src/deploy.config.ts` (patch) |

The workflow runs these steps, in this order:

1. Check out the commit, set up pnpm and Node 24, and restore the Turborepo cache in `.turbo/cache`. The cache key holds the branch and the commit SHA, and a run falls back to its branch's newest cache, then to `main`'s.
2. `pnpm install --frozen-lockfile`. A `package.json` edited without its lockfile fails here.
3. `pnpm ci:prepare`. It runs `ci:prepare:env` first, then every other root script whose name starts with `ci:prepare:`, one at a time, in the order `package.json` lists them. It prints the list of steps, and the first step that fails stops the run with its exit code. `ci:prepare:env` runs `node packages/env/scripts/env-setup.ts --example`, which writes each service's `.env` from the defaults in `packages/env/.env.example`. It refuses nothing, and a key with no default is written blank.
4. `pnpm lint`, `pnpm typecheck` and `pnpm test`. `test` passes with no test files, so a project with testing off stays green.
5. `pnpm build`. A broken build fails here, not at deploy time.
6. `pnpm run --if-present ci:e2e`. It runs only when the root `package.json` has a `ci:e2e` script. The `e2e` module adds one, which runs the browser suite.

## When the workflow runs

- **A push runs it on `main` only.** Every other branch, `hotfix-*` included, gets its run from its pull request, and that run carries the branch's head SHA. So the deploy gate finds a run on a hotfix branch too.
- **A run on `main` is never cancelled.** `pnpm deploy:production` reads the run on the deploy commit. If a second merge cancelled the run on the first merge commit, the deploy gate would find a cancelled run and stop. So each commit on `main` gets its own concurrency group, and `cancel-in-progress` is `${{ github.ref != 'refs/heads/main' }}`. The own group matters: GitHub keeps one pending run per group and cancels the older pending run even when `cancel-in-progress` is false. A pull request groups by its number, and a second push to it cancels its older run, whose answer is worthless.
- **Every `uses:` is pinned to a 40-character commit SHA**, with the release tag in a `# vX.Y.Z` comment. A tag can be moved to other code, and a SHA cannot. A newer saasaloy release brings newer pins.

## The workflow file does not change

The CLI writes `ci.yml` once. No module patches it, and the steps above are the whole file. A module that needs CI work adds a script to the root `package.json` under `when: { installed: ["ci"] }`:

| Module | Script | Runs |
| --- | --- | --- |
| `database-postgres` | `ci:prepare:database` | `docker compose up -d --wait`, the Postgres from `compose.yaml` |
| `e2e` | `ci:prepare:e2e` | writes `packages/env/.env`, then `pnpm env:setup`, then `pnpm e2e:install --with-deps` |
| `e2e` | `ci:e2e` | `pnpm e2e`, the browser suite |

`saasaloy add ci` after that module writes its script too. `saasaloy remove ci` deletes the workflow, `ci-prepare.ts` and the `ci:*` scripts the modules added, and resets `ciWorkflow`. The job sets `DATABASE_URL` to the compose database's literal development credentials. Only the Postgres driver reads it, and the test setup creates `<database>_test` on that server.

To add a CI step of your own, add a `ci:prepare:<name>` script to the root `package.json`. Edit `ci.yml` only for a step that cannot be a script, such as a service container or a secret. `saasaloy update` then merges the file three ways, keeps your step, and leaves conflict markers where upstream changed the same lines.

## The e2e suite

With `e2e` installed, `ci:prepare:e2e` makes the job ready for the suite and `ci:e2e` runs it.

`ci:prepare:e2e` runs `packages/e2e/ci-prepare.ts`, which copies `packages/env/.env.example` to `packages/env/.env` and puts the job's `DATABASE_URL` in the blank `DATABASE_URL` line. It keeps a `packages/env/.env` that already exists. Then `pnpm env:setup` replaces the files `ci:prepare:env` wrote and generates each `# @generate-local` secret. `env:setup` refuses a key with no value, so a key with no default stops the step here and the log names it. Then `pnpm e2e:install --with-deps` downloads Chromium and the system libraries it needs.

The job's `DATABASE_URL` names the Postgres server, not a database of the project. `pnpm e2e` runs `pnpm db:setup`, which creates the project's own database on the compose server and writes its URL to `apps/api/.env`. On CI the suite then runs `pnpm db:seed` without the job's `DATABASE_URL`, so the seed and the api both use that database. The migrations must be in the repository: run `pnpm --filter @repo/db db:generate` and commit `packages/db/migrations/` before the first run.

A `# @generate-local` secret is new on every run, so a service that has one, such as the api with `storage`, builds again and does not use the cached build of an older run.

On CI, `pnpm e2e` serves built apps rather than dev servers, because `CI` is set and `E2E_SERVE` is unset. The suite builds each app again, although the job's `pnpm build` step runs first: it builds with turbo's `--only` flag, which gives the build another cache key. Set `E2E_SERVE=dev` in the `ci:e2e` script to use dev servers. The `saasaloy-e2e` skill explains the two modes.

## The deploy gate

`pnpm deploy:production` checks that `ci.yml` passed on `HEAD` before it deploys, because the module set `ciWorkflow: "ci.yml"` in `packages/tooling/src/deploy.config.ts`. `pnpm deploy:production --dry-run` prints the gate as on. To turn it off, set `ciWorkflow` back to `undefined`. The patch writes only while the value reads `undefined`, so a value you set stays.

## When CI is red

- Run the failing step locally first: `pnpm lint && pnpm typecheck && pnpm test && pnpm build`. The workflow runs nothing that a local shell cannot. Do not run `pnpm ci:prepare` on your own checkout: `ci:prepare:env` overwrites each service's `.env` with the example's defaults. Run `pnpm env:setup` afterwards if you did.
- `test` or `build` fails naming an unset key (an `EnvValidationError` in a test): CI writes that key blank, because `packages/env/.env.example` gives it no default. Give it a local default there, under its `# @services` line. A secret never gets a default; a step that needs a secret needs a CI secret and a `ci:prepare:<name>` script that writes it.
- A new project with `email` meets this on its first CI run: `EMAIL_PROVIDER` and `EMAIL_FROM` have no default, and the api route tests read them. Set the local values in `packages/env/.env.example`, for example `EMAIL_PROVIDER=console` with `email-console` installed and `EMAIL_FROM=hello@example.test`. The module ships no default on purpose, because the provider key must name a provider the project chose.
- `test` cannot reach Postgres on `localhost:5432`, and the `pnpm ci:prepare` step shows no `ci:prepare:database`: the root `ci:prepare` script still holds the pnpm pattern `(?!env$)`, which pnpm 12 does not match. Run `saasaloy update`, or set the script to `node packages/tooling/src/ci-prepare.ts` if that file exists.
- `ci:prepare:env` fails with `Unknown option --example`: the project's `packages/env/scripts/env-setup.ts` is older than saasaloy 0.9.0. Run `saasaloy update` to take the current file.
- `install` fails with a lockfile error: run `pnpm install` and commit `pnpm-lock.yaml`.
- `ci:prepare:e2e` fails with `has no value for <KEY>`: `packages/env/.env.example` gives the key no default. Set a local default there, as for the unset key above.
- `ci:e2e` fails in `waitlist.spec.ts`: the landing page does not show the waitlist form. The Wire-up section of the `saasaloy-waitlist` skill has the lines that place it.
- `ci:prepare:database` times out: the container's health check failed. Read the step log for the `postgres` service output.

## Next

Run `saasaloy-deploy` to ship once `ci.yml` passes on `HEAD`.
