---
title: The app takes its initials, destination rule, record icon and route error from the shell
---

This note needs `shell/0006-shell-app-glue`. Apply it first.

## What update does

- `@app/lib/initials` is now `@repo/ui/lib/shell/initials`. The update deletes `src/lib/initials.ts`, and `src/components/app-shell.tsx` and `src/routes/profile.tsx` import `initialsOf` from the shell. The shell's `initialsOf` splits by grapheme, so a name that starts with an emoji, such as "🦊 Fox", gives `🦊F`. Before, the app showed half a surrogate pair.
- The update deletes `src/components/route-error.tsx`. `src/main.tsx` imports `RouteError` from `@repo/ui/components/shell/route-error`.
- `src/lib/redirect.ts` keeps `AUTH_SCREENS`, `AUTH_PATHS`, `toInternalPath`, `DEFAULT_DESTINATION` and `resolveDestination(value, isKnownRoute)`, and passes `AUTH_PATHS` to the shell's `resolveDestination`. `src/routes/__root.tsx`, `src/routes/sign-in.tsx` and the `auth-phone` routes do not change.
- `src/components/app-shell.tsx` takes `recordIcon` from `@repo/ui/lib/shell/record-icon`, and `useNavCounts` calls `onRestoredPage` from `@repo/ui/lib/shell/restored-page` in place of its own `pageshow` listener.

## What update merges

- `src/components/app-shell.tsx`, `src/lib/redirect.ts`, `src/main.tsx` and `src/routes/profile.tsx`, if you edited them. Keep your edits and take the shell imports. A row you added to `AUTH_SCREENS` stays.
- `apps/app/src/lib/initials.ts` and `apps/app/src/components/route-error.tsx`, if you edited them. The update keeps each one in place, no longer tracked, and the report lists it under `## Kept, no longer tracked`. Nothing imports it any more.

## What you do

1. If the report lists `apps/app/src/lib/initials.ts`, move your change into `packages/ui/src/lib/shell/initials.ts`, then delete `apps/app/src/lib/initials.ts`.
2. If the report lists `apps/app/src/components/route-error.tsx`, move your change into `packages/ui/src/components/shell/route-error.tsx`, then delete `apps/app/src/components/route-error.tsx`.
3. Change every import of `@app/lib/initials` in your own files to `@repo/ui/lib/shell/initials`.

## Verify

```sh
grep -rn "@app/lib/initials\|@app/components/route-error" apps packages
pnpm typecheck
pnpm test
```

The `grep` prints nothing. `pnpm typecheck` passes. Sign in to the app as a user whose name starts with an emoji, such as "🦊 Fox". The avatar shows `🦊F`.
