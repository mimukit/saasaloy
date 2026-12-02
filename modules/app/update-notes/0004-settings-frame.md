---
title: The app gets Settings with Profile and Security pages
---

This note needs `shell/0003-settings-layout`. Apply it first.

## What update does

The customer app gets a Settings page. The sidebar has one new row, Settings, in a new "Account" group. It is active on every settings page. `/settings` opens the first settings page, and each settings page renders inside the Settings frame with the page path "Settings / <page>".

Two settings pages ship with the app:

- `/profile`: the account's name, which the person can change, and the sign-in email, which they cannot.
- `/security`: a password change for an account with a password, and the list of signed-in sessions, each with a sign-out.

The `notification` and `api-keys-user` modules add their own settings pages when they are installed.

The update writes these new files:

- `apps/app/src/components/settings.ts`: the settings rows, `settingsFor(pathname)` and `FIRST_SETTINGS_PATH`.
- `apps/app/src/components/settings.generated.ts`: the `app.settings` table, the rows other modules add.
- `apps/app/src/lib/device.ts`: the "Chrome on macOS" label of a session.
- `apps/app/src/routes/settings.tsx`, `profile.tsx` and `security.tsx`.

## What update merges

- `apps/app/src/components/nav.ts`, if you edited it. Keep your edits and add a group `{ label: "Account", items: [{ to: "/settings", label: "Settings", icon: SettingsIcon }] }` after the last shipped group.
- `apps/app/src/components/app-shell.tsx`, if you edited it. Keep your edits and take the `SettingsLayout` wrap, the `root` and `trail` props, and the `inactiveProps` on `ShellNavLink`.
- `apps/app/src/components/commands.ts`, if you edited it. Keep your edits and add `...SETTINGS` to the rows the "Go to" commands walk.

## What you do

If your project has its own route at `/settings`, `/profile` or `/security`, rename it before you run the update. The update refuses to write over it.

## Verify

```sh
pnpm typecheck
```

Open `/settings` in the app. It opens Profile inside the Settings frame.
