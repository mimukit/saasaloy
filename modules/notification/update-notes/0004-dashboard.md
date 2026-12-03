---
title: Notifications shows on the app dashboard with an unread chip
---

This note needs `app/0006-dashboard`. Apply it first.

## What update does

- The Notifications `app.nav` row shows on the app dashboard as "Open notifications" (`G N`).
- The unread `app.navCounts` row gets the chip "unread notification" / "unread notifications", so the app dashboard shows "4 unread notifications" while any are unread.

The CLI writes the rows into `apps/app/src/components/nav.generated.ts` and `nav-counts.generated.ts`.

## What update merges

Nothing. The table files are generated in full on every run.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
```

Open the app dashboard with an unread notification. The chip links to `/notifications`.
