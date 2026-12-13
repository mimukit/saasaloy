---
title: The shell ships the app glue both signed-in apps share
when:
  installed:
    - shell
---

## What update does

The update writes five new files under `packages/ui/src/`. Each holds a rule that `admin` and `app` each kept a copy of:

- `lib/shell/initials.ts`: `initialsOf(name)`, the avatar initials. It splits by grapheme, so a name that starts with an emoji, such as "🦊 Fox", gives `🦊F` and not half a surrogate pair.
- `lib/shell/destination.ts`: `DEFAULT_DESTINATION`, `toInternalPath(value)` and `resolveDestination(search, { authPaths, isKnownRoute })`, the rule that picks where a visitor goes after a sign-in.
- `lib/shell/record-icon.ts`: `recordIcon(to, rows)`, the icon of the nav row that holds a record result's path.
- `lib/shell/restored-page.ts`: `onRestoredPage(listener, target = window)`, which runs `listener` when the browser restores the page from its back-forward cache and returns the function that stops it.
- `components/shell/route-error.tsx`: `RouteError`, the router's default error component. It takes `{ error, reset }` and imports no router.

## What update merges

Nothing. The files are new.

## What you do

Nothing. The `admin` and `app` updates switch to these files.

## Verify

```sh
pnpm typecheck
```
