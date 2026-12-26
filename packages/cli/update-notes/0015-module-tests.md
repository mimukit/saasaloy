---
title: Modules ship their unit tests, more route tests and a schema check
version: 0.17.0
---

This note applies to a project with `testing.mode` `tests-after` or `tdd` in `saasaloy.json`. With `off`, `update` writes none of these files and changes no script.

## What update does

- Each installed module writes its unit tests as `<name>.test.ts` beside the code they test. `feature-flags`, `mobile`, `payment`, `storage`, `subscription` and `waitlist` write their route tests in `apps/api/src/routes/`.
- `database-postgres` adds `packages/db/scripts/check.ts` and two scripts in `packages/db/package.json`: `db:check`, and `test`, which runs it. `pnpm test` now fails before Vitest when a table in `packages/db/src/schema/` has no migration.
- `oxlint.config.mjs` relaxes a few shape rules for `*.test.ts` files, such as the number of `expect` calls in one test.
- A test you wrote at one of these paths stays as it is. The report names the first one and gives the count.

## What update merges

- `packages/db/package.json`, if it already has a `test` script. Keep yours and run the check first: `"test": "pnpm run db:check && vitest run"`.
- `oxlint.config.mjs`, if you edited it. Take the `testRules` block and the override that uses it, or the new tests fail `pnpm lint`.

## What you do

1. Run `pnpm test`. When it stops at `db:check`, run `pnpm --filter @repo/db db:generate`, review the SQL, and commit it.
2. When a module's new test fails, read what it says about your change to that module. Change the test if the change was on purpose.
3. To replace a test of yours with the module's, delete yours and run `saasaloy update` again.

## Verify

```sh
pnpm check
```
