---
title: The admin palette searches CMS entries
---

This note needs `admin/0011-record-search`. Apply it first.

## What update does

`GET /admin/cms/search` finds entries of every registered collection by a part of the working title or slug, behind the admin gate. It answers `{ results: [{ id, title, subtitle, to }] }`, takes `q` of 1 to 100 characters and `limit` up to 10 (5 by default), and matches `%`, `_` and `\` in `q` as themselves. The subtitle reads "<collection label> · <status>", and a result opens `/cms/<collection>/<id>`.

An `admin.searchSources` row adds the source "Entries". New repository function: `searchEntries`.

## What update merges

- `apps/api/src/routes/cms.ts` and `packages/db/src/repositories/cms.ts`, if you edited them. Keep your edits and add the route and the function.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
pnpm test
```

Type a part of a post title in the admin palette. The post shows under "Entries".
