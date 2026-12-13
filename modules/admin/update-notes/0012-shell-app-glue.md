---
title: The admin takes its initials, destination rule, record icon and route error from the shell
---

This note needs `shell/0006-shell-app-glue`. Apply it first.

## What update does

- `@admin/lib/initials` is now `@repo/ui/lib/shell/initials`. The update deletes `src/lib/initials.ts`, and `src/components/app-shell.tsx`, `src/routes/users.tsx`, `src/routes/members.tsx` and `src/routes/activity.tsx` import `initialsOf` from the shell.
- The update deletes `src/components/route-error.tsx`. `src/main.tsx` imports `RouteError` from `@repo/ui/components/shell/route-error`.
- `src/lib/redirect.ts` keeps `toInternalPath`, `DEFAULT_DESTINATION` and `resolveDestination(value, isKnownRoute)`, and passes its one auth path, `/login`, to the shell's `resolveDestination`. `src/routes/login.tsx` does not change.
- `src/components/app-shell.tsx` takes `recordIcon` from `@repo/ui/lib/shell/record-icon`. `useNavCounts` calls `onRestoredPage` from `@repo/ui/lib/shell/restored-page`, so a page the browser restores from its back-forward cache refetches every nav count. Before, the admin showed the old counts until the next window focus.

## What update merges

- `src/components/app-shell.tsx`, `src/lib/redirect.ts`, `src/main.tsx`, `src/routes/users.tsx`, `src/routes/members.tsx` and `src/routes/activity.tsx`, if you edited them. Keep your edits and take the shell imports.
- `apps/admin/src/lib/initials.ts` and `apps/admin/src/components/route-error.tsx`, if you edited them. The update keeps each one in place, no longer tracked, and the report lists it under `## Kept, no longer tracked`. Nothing imports it any more.

## What you do

1. If the report lists `apps/admin/src/lib/initials.ts`, move your change into `packages/ui/src/lib/shell/initials.ts`, then delete `apps/admin/src/lib/initials.ts`.
2. If the report lists `apps/admin/src/components/route-error.tsx`, move your change into `packages/ui/src/components/shell/route-error.tsx`, then delete `apps/admin/src/components/route-error.tsx`.
3. Change every import of `@admin/lib/initials` in your own files, and in a module that is not part of Saasaloy, to `@repo/ui/lib/shell/initials`.

## Verify

```sh
grep -rn "@admin/lib/initials\|@admin/components/route-error" apps packages
pnpm typecheck
pnpm test
```

The `grep` prints nothing. `pnpm typecheck` passes. Sign in to the admin as a user whose name starts with an emoji, such as "🦊 Fox". The avatar shows `🦊F`.
