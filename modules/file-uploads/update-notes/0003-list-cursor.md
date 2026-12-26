---
title: The file list no longer skips rows between two pages
---

## What update does

`listObjects` in `packages/db/src/repositories/objects.ts` compares and orders `created_at` in whole milliseconds, which is what its cursor holds. Postgres stores microseconds, so a page boundary between two files of the same millisecond dropped the second one from the list. A cursor with a number outside the date range now answers the first page instead of a 500.

The schema does not change, so there is no migration. A cursor from before the update still works.

## What update merges

- `packages/db/src/repositories/objects.ts`, if you edited it. Keep your edits and take `createdAtMs` and `at` in `listObjects`, the `sql` import, and the date check in `decodeCursor`.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
pnpm test
```
