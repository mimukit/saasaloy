---
title: Roles moves from the admin sidebar into Settings at the same URL
---

This note needs `admin/0008-settings-frame`. Apply it first.

## What update does

Roles leaves the admin sidebar and becomes a page of the admin Settings frame. The module's `admin.nav` row becomes an `admin.settings` row, so the CLI writes it into `apps/admin/src/components/settings.generated.ts` and removes it from `nav.generated.ts`. The URL stays `/roles`, and `apps/admin/src/routes/roles.tsx` does not move. A bookmark or a link to `/roles` keeps working, and the "Go to Roles" command still opens it.

## What update merges

Nothing. Both table files are generated in full on every run.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
```

Open `/roles` in the admin app. It renders inside the Settings frame with the page path "Settings / Roles", and the sidebar has no Roles row.
