---
title: The admin sidebar groups rows by activity, and Overview becomes Dashboard
---

This note needs `admin/0008-settings-frame`. Apply it first.

## What update does

`apps/admin/src/components/nav.ts` exports `NAV_GROUPS`, the sidebar groups in the order the sidebar shows them: Work, People, Shop, Payments, Content, Messaging, Team. The "Manage" group is gone. A nav row names one of these groups, and a row that names another one fails `pnpm typecheck` and throws when the nav loads. A new group is an edit to `NAV_GROUPS`.

The shipped rows move: Dashboard in Work, Users in People, Activity and Settings in Team. The "Overview" row is now "Dashboard" and keeps `G O`, and the page header of `src/routes/index.tsx` reads "Dashboard". Settings is the last row of the last group whatever modules are installed.

`withRows` is exported, so a test of your own can apply rows to the shipped areas.

## What update merges

- `apps/admin/src/components/nav.ts`, if you edited it. Keep your edits and take `NAV_GROUPS`, `NavGroupLabel`, `SETTINGS_PATH`, the new shipped groups and the new body of `withRows`. Move each row of your own from "Manage" to a group of `NAV_GROUPS`, or add its group to the list.
- `apps/admin/src/routes/index.tsx`, if you edited it. Keep your edits and take the "Dashboard" title.

## What you do

If a row of your own used "Manage" or another group of its own, pick a group of `NAV_GROUPS` for it, or add the group to the list in the position the sidebar should show it.

## Verify

```sh
pnpm typecheck
```

Open the admin app. The sidebar shows Work, People, Team and the groups of the installed modules in list order, with no "Manage" group, and Settings is the last row.
