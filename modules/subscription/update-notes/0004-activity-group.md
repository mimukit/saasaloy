---
title: The Subscription row moves to the Payments group of the admin sidebar
---

This note needs `admin/0009-activity-groups`. Apply it first.

## What update does

The module's `admin.nav` row moves from the "Manage" group to the "Payments" group. The CLI writes the new group into `apps/admin/src/components/nav.generated.ts`. The URL, the route file and the "Go to Subscription" command do not change.

## What update merges

Nothing. The table file is generated in full on every run.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
```

Open the admin app. The Subscription row is in the Payments group of the sidebar.
