---
title: notify() runs channels, and the phone app gets a Notifications tab
---

## What update does

- `apps/api/src/lib/notify.ts` runs each entry of the new `notification.channels` table after it writes a notification. The table is empty unless the `push` module is installed, so `notify` does the same as before.
- With `mobile` installed, `apps/mobile` gets a Notifications tab at `src/app/(tabs)/notifications.tsx`.
- With `push` installed, each notification is also queued as a push to the user's phones. `apps/api/src/lib/push-channel.ts` holds it.

The CLI writes `apps/api/src/lib/notification-channels.generated.ts`.

## What update merges

`apps/api/src/lib/notify.ts`, when you changed it. Keep the `CHANNELS` loop after `insertNotification`, or nothing is pushed. A project that keeps its own older `notify.ts` and adds `push` fails `pnpm typecheck`, because `push-channel.ts` imports the `NotificationChannel` type from it.

## What you do

Nothing, unless you add `push`. Then read "Push" in the `saasaloy-notification` skill: a `notify` call inside a transaction can push before the commit.

## Verify

```sh
pnpm typecheck
pnpm exec vitest run apps/api/src/lib/notify.test.ts
```
