---
title: The command module opens the palette from the dashboard and marks Show all shortcuts as a quick action
when:
  installed:
    - command
---

This note needs `shell/0004-dashboard`. Apply it first.

## What update does

`packages/ui/src/containers/command/command-root.tsx` fills the three new `ShortcutHints` fields: `paletteKeycaps`, `openPalette` and `quickActions`. The dashboard's search box opens the palette through `openPalette`, and its quick action list adds every available command marked `quickAction`.

The module's own "Show keyboard shortcuts" command (`?`) is marked `quickAction: "Show all shortcuts"`, so it shows on both dashboards.

`packages/ui/src/lib/command/registry.ts` gains `quickActionCommands(resolved)`.

## What update merges

- `packages/ui/src/containers/command/command-root.tsx` and `lib/command/registry.ts`, if you edited them. Keep your edits and add the new hint fields and the function.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
```

Open the admin or app home screen. The search box opens the palette, and "Show all shortcuts" opens the shortcut sheet on click and on `?`.
