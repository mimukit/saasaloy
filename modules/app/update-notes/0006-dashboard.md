---
title: The app home screen becomes the Dashboard, and Profile gets G S
---

This note needs `app/0005-activity-groups` and `shell/0004-dashboard`. Apply them first.

## What update does

`apps/app/src/routes/index.tsx` renders the shell `Dashboard` block in place of the welcome card and the empty state: a greeting, a search box that opens the palette, a chip for each count with work in it, and the quick actions.

`src/components/quick-actions.ts` is new. It lists the rows the dashboard reads (`QUICK_ACTION_SOURCES`) and the order it shows them in (`QUICK_ACTION_ORDER`).

A nav or settings row takes an optional `quickAction`: `true` shows its label on the dashboard, a string shows that text. The Profile settings row gets the shortcut `G S` and shows "Edit your profile". A `NavCountSource` takes an optional `chip: { one, other }`. `ShellNavLink` is exported from `src/components/app-shell.tsx`.

## What update merges

- `apps/app/src/routes/index.tsx`, if you edited it. Take the new file, then put your own first screen on a route of its own with a nav row marked `quickAction`.
- `apps/app/src/components/nav.ts`, `settings.ts`, `nav-counts.ts` and `app-shell.tsx`, if you edited them. Keep your edits and take the `quickAction` fields, the `chip` field and the exported `ShellNavLink`.

## What you do

If a row of your own already uses `G S`, pick another letter for it; `pnpm test` fails on two commands with one shortcut.

## Verify

```sh
pnpm typecheck
```

Open the app at `/`. "Edit your profile" opens `/profile` on click and on `G S`.
