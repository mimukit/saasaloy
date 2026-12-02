---
title: Flags moves from the admin sidebar into Settings at the same URL
---

This note needs `admin/0008-settings-frame`. Apply it first.

## What update does

Flags leaves the admin sidebar and becomes a page of the admin Settings frame. The module's `admin.nav` row becomes an `admin.settings` row, so the CLI writes it into `apps/admin/src/components/settings.generated.ts` and removes it from `nav.generated.ts`. The URL stays `/flags`, and `apps/admin/src/routes/flags.tsx` does not move. A bookmark or a link to `/flags` keeps working, and the "Go to Flags" command still opens it.

## What update merges

Nothing. Both table files are generated in full on every run.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
```

Open `/flags` in the admin app. It renders inside the Settings frame with the page path "Settings / Flags", and the sidebar has no Flags row.
