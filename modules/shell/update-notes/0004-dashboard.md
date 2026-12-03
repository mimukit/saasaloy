---
title: The shell gains a Dashboard block, chip text for live counts and quick actions
when:
  installed:
    - shell
---

## What update does

The update writes three files under `packages/ui/src/`:

- `blocks/shell/dashboard.tsx`: the `Dashboard` block both home screens render. It shows a greeting by the time of day with the first word of the session name, a box that opens the command palette, one chip for each live count above 0, and the quick actions with their key sequences.
- `lib/shell/greeting.ts`: `greetingFor(hour)`, `firstNameOf(name)` and `greeting(hour, name)`.
- `lib/shell/quick-actions.ts`: the `QuickAction` type, `quickActionRows` and `orderQuickActions`.

`lib/shell/nav-counts.ts` gains `NavCountChip`, `chipText` (plural form through `Intl.PluralRules`) and `dashboardChips`. A live count of 0, or one that is not known, shows no chip.

`lib/shell/commands.ts` changes the command contract:

- `Command` takes an optional `quickAction: true | string`. The dashboard lists a marked command: `true` shows its title, a string shows that text.
- `CommandContext.source` can be `"dashboard"`.
- `ShortcutHints` gains `paletteKeycaps`, `openPalette` and `quickActions`, which the `command` module fills. Without `command`, `useShortcutHints()` returns `null`, and the dashboard hides the search box and the keycaps.

`lib/shell/command-registration.ts` registers a command again when its `quickAction` changes.

## What update merges

- `packages/ui/src/lib/shell/commands.ts`, `lib/shell/nav-counts.ts` and `lib/shell/command-registration.ts`, if you edited them. Keep your edits and add the new fields and functions.

## What you do

Update `command` in the same run if it is installed: its provider must fill the three new `ShortcutHints` fields, or `pnpm typecheck` fails in `command-root.tsx`.

## Verify

```sh
pnpm typecheck
```
