---
title: The app sidebar groups rows by activity, and Home moves to the Work group
---

This note needs `app/0004-settings-frame`. Apply it first.

## What update does

`apps/app/src/components/nav.ts` exports `NAV_GROUPS`, the sidebar groups in the order the sidebar shows them: Work, Workspace, Account. Home moves from Workspace to Work, and Settings stays in Account. A nav row names one of these groups, and a row that names another one fails `pnpm typecheck` and throws when the nav loads. A new group is an edit to `NAV_GROUPS`. Settings is the last row of the last group whatever modules are installed.

`withRows` is exported, so a test of your own can apply rows to the shipped areas.

## What update merges

- `apps/app/src/components/nav.ts`, if you edited it. Keep your edits and take `NAV_GROUPS`, `NavGroupLabel`, `SETTINGS_PATH`, the Work group and the new body of `withRows`. Move each row of your own to a group of `NAV_GROUPS`, or add its group to the list.

## What you do

If a row of your own names a group of its own, pick a group of `NAV_GROUPS` for it, or add the group to the list in the position the sidebar should show it.

## Verify

```sh
pnpm typecheck
```

Open the app. The sidebar shows Home under Work, the module rows under Workspace, and Settings last under Account.
