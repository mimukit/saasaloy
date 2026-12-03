---
title: The admin home screen becomes the Dashboard, and modules can add page actions
---

This note needs `admin/0009-activity-groups` and `shell/0004-dashboard`. Apply them first.

## What update does

`apps/admin/src/routes/index.tsx` renders the shell `Dashboard` block: a greeting, a search box that opens the palette, a chip for each count with work in it, and the quick actions. The users card and the newest sign-ups card are gone, and `newestUsersQuery` and `NEWEST_USERS_COUNT` leave `src/lib/users-query.ts`.

New files:

- `src/components/actions.ts` reads the new `admin.actions` table (`actions.generated.ts`): palette commands that open a page with no sidebar row, such as ecommerce's "Add a product" (`C P`). `components/commands.ts` gives each row a command under its own label.
- `src/components/quick-actions.ts` lists the rows the dashboard reads (`QUICK_ACTION_SOURCES`) and the order it shows them in (`QUICK_ACTION_ORDER`).
- `src/lib/nav-count.ts` holds `navCountQuery`, which the sidebar and the dashboard share, so a chip and its badge read one fetch under `["nav-count", to]`.

A nav, settings or action row takes an optional `quickAction`: `true` shows its label on the dashboard, a string shows that text. The Users row shows "Find a user" and the Activity row "See activity". A `NavCountSource` takes an optional `chip: { one, other }`. `ShellNavLink` is exported from `src/components/app-shell.tsx`.

## What update merges

- `apps/admin/src/routes/index.tsx`, if you edited it. Take the new file, then move a card of your own below the `Dashboard` block or onto a page of its own.
- `apps/admin/src/components/nav.ts`, `settings.ts`, `commands.ts`, `nav-counts.ts`, `app-shell.tsx` and `src/lib/users-query.ts`, if you edited them. Keep your edits and take the `quickAction` fields, the actions commands, the `chip` field, the exported `ShellNavLink` and `navCountQuery` from `src/lib/nav-count.ts`.

## What you do

To show a page of your own on the dashboard, add `quickAction: true` (or a label) to its nav row, and add its `to` to `QUICK_ACTION_ORDER` where the list should show it.

## Verify

```sh
pnpm typecheck
pnpm test
```

Open the admin app at `/`. The greeting is centered, the search box opens the palette, and "Find a user" opens `/users` on click and on `G U`.
