---
title: The Teams row moves to the People group of the admin sidebar
---

This note needs `admin/0009-activity-groups`. Apply it first.

## What update does

The module's `admin.nav` row moves from the "Manage" group to the "People" group. The CLI writes the new group into `apps/admin/src/components/nav.generated.ts`. It sorts with `order` 10, so People reads Users, Teams, Login codes. The URL, the route file and the "Go to Teams" command do not change.

## What update merges

Nothing. The table file is generated in full on every run.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
```

Open the admin app. The Teams row is in the People group of the sidebar.
