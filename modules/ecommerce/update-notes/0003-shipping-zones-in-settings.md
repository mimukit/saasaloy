---
title: Shipping zones moves from the admin sidebar into Settings at the same URL
---

This note needs `admin/0008-settings-frame`. Apply it first.

## What update does

Shipping zones leaves the admin sidebar and becomes a page of the admin Settings frame. The module's `admin.nav` row becomes an `admin.settings` row, so the CLI writes it into `apps/admin/src/components/settings.generated.ts` and removes it from `nav.generated.ts`. The URL stays `/shop/shipping-zones`, and `apps/admin/src/routes/shop/shipping-zones.tsx` does not move. A bookmark or a link to `/shop/shipping-zones` keeps working, and the "Go to Shipping zones" command still opens it.

## What update merges

Nothing. Both table files are generated in full on every run.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
```

Open `/shop/shipping-zones` in the admin app. It renders inside the Settings frame with the page path "Settings / Shipping zones", and the sidebar has no Shipping zones row.
