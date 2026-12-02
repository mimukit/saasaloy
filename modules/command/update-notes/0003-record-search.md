---
title: The command palette searches records above the commands
when:
  installed:
    - command
---

This note needs `shell/0005-record-search`. Apply it first.

## What update does

`packages/ui/src/containers/command/command-root.tsx` reads the app's `RecordSearchContext`. For a query of 2 to 100 characters, 200 ms after the last key, it asks every search source at once with `GET <path>?q=<text>&limit=5` and shows each source's results under its label, above the command groups. Enter on a result opens its `to`.

- A source that fails (a status other than 2xx, a network error, a body of the wrong shape) leaves out only its own group and shows no error.
- When every source answers with no result, one muted line reads "No records match “<query>”." above the commands.
- The header trigger reads "Search records or commands…" when the app has a search source, and "Search commands…" when it has none. It is 256 px wide, and 320 px from 1024 px up with a source, so the full label fits beside the "Ctrl K" keycaps.

`packages/ui/src/blocks/command/command-palette.tsx` draws the record rows: the source's group label, the title, the subtitle and the icon the app picks. New file: `packages/ui/src/lib/command/record-search.ts`, the timing, the 2-character minimum, the request and the per-source failure rule.

An app that provides no context, or one with no source, works as before.

## What update merges

- `packages/ui/src/containers/command/command-root.tsx` and `blocks/command/command-palette.tsx`, if you edited them. Keep your edits and add the record search.
- `packages/e2e/specs/command-keyboard.spec.ts` gains a test that finds a seeded user by email in the admin palette and opens the user with Enter.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
```

Open the admin app, press Cmd/Ctrl+K and type a part of a user's email. The user shows under "Users", and Enter opens the user.
