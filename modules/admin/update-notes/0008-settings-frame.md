---
title: Members moves from the admin sidebar into Settings at the same URL, and a System page takes the health card
---

This note needs `shell/0003-settings-layout`. Apply it first.

## What update does

The admin app gets a Settings page. The sidebar has one new row, Settings, in a new "Team" group. It is active on every settings page. `/settings` opens the first settings page, and each settings page renders inside the Settings frame with the page path "Settings / <page>".

Members moves from the sidebar into Settings. Its URL stays `/members`, `src/routes/members.tsx` does not move, and `G M` still opens it. A bookmark or a link to `/members` keeps working.

The health card moves from the Overview (`src/routes/index.tsx`) to a new System settings page at `/system` (`src/routes/system.tsx`). The Overview keeps the users card and the newest sign-ups.

The update writes these new files:

- `apps/admin/src/components/settings.ts`: the settings rows, `settingsFor(pathname)` and `FIRST_SETTINGS_PATH`.
- `apps/admin/src/components/settings.generated.ts`: the `admin.settings` table, the rows other modules add.
- `apps/admin/src/routes/settings.tsx` and `apps/admin/src/routes/system.tsx`.

A module that adds a settings page now adds an `admin.settings` row in place of an `admin.nav` row. Its route file stays where it is.

## What update merges

- `apps/admin/src/components/nav.ts`, if you edited it. Keep your edits, remove the Members row, and add a group `{ label: "Team", items: [{ to: "/settings", label: "Settings", icon: SettingsIcon }] }` after the last shipped group.
- `apps/admin/src/components/app-shell.tsx`, if you edited it. Keep your edits and take the `SettingsLayout` wrap, the `root` and `trail` props, and the `inactiveProps` on `ShellNavLink`.
- `apps/admin/src/components/commands.ts`, if you edited it. Keep your edits and add `...SETTINGS` to the rows the "Go to" commands walk.
- `apps/admin/src/routes/index.tsx`, if you edited it. Keep your edits and remove the health card.

## What you do

If your project has its own route at `/settings` or `/system`, rename it before you run the update. The update refuses to write over it.

## Verify

```sh
pnpm typecheck
```

Open `/settings` in the admin app. It opens Members inside the Settings frame, and the sidebar marks Settings.
