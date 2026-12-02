---
title: Payments gets G P and a dashboard chip
---

This note needs `admin/0010-dashboard`. Apply it first.

## What update does

- The Payments `admin.nav` row gets the shortcut `G P` and the dashboard quick action "Review payments".
- The review `admin.navCounts` row gets the chip "payment to review" / "payments to review", so the admin dashboard shows "2 payments to review" while payments wait for review.

The CLI writes the rows into `apps/admin/src/components/nav.generated.ts` and `nav-counts.generated.ts`.

## What update merges

Nothing. The table files are generated in full on every run.

## What you do

If a command of your own uses `G P`, pick another key for it.

## Verify

```sh
pnpm typecheck
```

Open the admin dashboard. "Review payments" opens `/payments` on click and on `G P`.
