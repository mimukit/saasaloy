---
title: The ci workflow runs the e2e suite
---

This note applies to a project with both `ci` and `e2e`. Without `ci`, only `prepare.ts` changes, and only for a run with `CI=true`.

## What update does

The root `package.json` gets two scripts. `ci:prepare:e2e` writes `packages/env/.env` from the example, runs `pnpm env:setup`, and installs Chromium with its system libraries. `ci:e2e` runs `pnpm e2e`. The workflow file does not change: `pnpm ci:prepare` finds the first script, and the last step of `ci.yml` runs the second. If you wrote a script of the same name with another command, `update` puts conflict markers in the root `package.json` and reports them.

`packages/e2e/prepare.ts` runs `pnpm db:setup` and `pnpm db:seed` without `DATABASE_URL` from the environment when `CI` is `true`. A job sets that key to a Postgres server, and the seed now always goes to the database `db:setup` made.

## What update merges

The root `package.json`, if you wrote your own `ci:e2e` or `ci:prepare:e2e`. Keep one line for each name. Yours is right when it does more than the new one, such as `E2E_SERVE=dev pnpm e2e`.

`packages/e2e/prepare.ts`, `packages/e2e/lib/project.ts` and `packages/e2e/tsconfig.json`, if you edited them. Keep your edits and take `projectEnv`, its use in `pnpm()`, and `ci-prepare.ts` in the `include` list.

## What you do

1. Give every key that `pnpm env:setup` needs a local default in `packages/env/.env.example`. `ci:prepare:e2e` stops at a key with no default and names it.
2. Commit `packages/db/migrations/`, because the suite's database gets its tables from it.
3. If your own workflow job already runs `pnpm e2e`, delete that job or the `ci:e2e` script, so the suite runs once.

## Verify

```sh
CI=true E2E_SERVE=built pnpm e2e
```

Run it on a feature branch with no `pnpm dev` running. It drops this branch's development database at the end. Then open a pull request. The `ci` run lists `ci:prepare:e2e` in the `pnpm ci:prepare` step, and its last step runs the specs.
