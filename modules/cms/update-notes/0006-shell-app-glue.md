---
title: The CMS entry list takes initialsOf from the shell
---

This note needs `shell/0006-shell-app-glue` and `admin/0012-shell-app-glue`. Apply them first.

## What update does

`apps/admin/src/routes/cms/$collection/index.tsx` imports `initialsOf` from `@repo/ui/lib/shell/initials` in place of `@admin/lib/initials`, which the `admin` update deletes.

## What update merges

- `apps/admin/src/routes/cms/$collection/index.tsx`, if you edited it. Keep your edits and take the new import.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
```
