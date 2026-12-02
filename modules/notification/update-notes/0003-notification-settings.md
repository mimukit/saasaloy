---
title: The notification preferences get a page in the app's Settings
---

This note needs `app/0004-settings-frame`. Apply it first.

## What update does

The app's Settings frame lists a Notifications page at `/notification-settings`, with one switch per category. It is the Preferences tab of `/notifications` on a page of its own, and both read and save the same preferences. The Notifications row stays in the sidebar and still opens the inbox at `/notifications`.

The update writes `apps/app/src/routes/notification-settings.tsx` and `apps/app/src/components/notification-preferences-panel.tsx`, and the module's new `app.settings` row goes into `apps/app/src/components/settings.generated.ts`.

## What update merges

- `apps/app/src/routes/notifications.tsx`, if you edited it. Keep your edits, delete the `Preferences` function and `fetchPreferences`, and render `<NotificationPreferencesPanel />` from `@app/components/notification-preferences-panel` in the Preferences tab.

## What you do

If your project has its own route at `/notification-settings`, rename it before you run the update.

## Verify

```sh
pnpm typecheck
```

Open `/settings` in the app and pick Notifications. The page shows the same switches as the Preferences tab of `/notifications`.
