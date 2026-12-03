---
title: Orders gets G R and a dashboard chip, and "Add a product" is a command on C P
---

This note needs `admin/0010-dashboard`. Apply it first.

## What update does

- The Orders `admin.nav` row gets the shortcut `G R` and the dashboard quick action "Open orders".
- The orders `admin.navCounts` row gets the chip "order awaiting a call" / "orders awaiting a call", so the admin dashboard shows "3 orders awaiting a call" while orders wait for a call.
- A new `admin.actions` row adds the command "Add a product" on `C P`, which opens `/shop/products/new`, and shows it as a dashboard quick action.

The CLI writes the rows into `apps/admin/src/components/nav.generated.ts`, `nav-counts.generated.ts` and `actions.generated.ts`.

## What update merges

Nothing. The table files are generated in full on every run.

## What you do

If a command of your own uses `G R` or `C P`, pick other keys for it.

## Verify

```sh
pnpm typecheck
```

Open the admin dashboard. "Open orders" and "Add a product" are in the quick actions, and `C P` opens the new product form.
