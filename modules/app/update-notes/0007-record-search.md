---
title: The app gains an empty search source table, and settings commands get their own ids
---

This note needs `shell/0005-record-search` and `command/0003-record-search`. Apply them first.

## What update does

- A new table, `app.searchSources`, written to `apps/app/src/components/search-sources.generated.ts`. No shipped module adds a row, so the table is empty.
- New seed file `src/components/search-sources.ts` holds the `SearchSource` type (`{ id, label, path }`) and `SEARCH_SOURCES`.
- `src/components/commands.ts` gives a settings row's "Go to" command the id `app.go-to-settings-<label>`. The Notifications settings row and the Notifications sidebar row both made `app.go-to-notifications`, and in development that conflict threw on every page. `goToId(label, source)` builds both forms.
- `src/components/app-shell.tsx` provides `RecordSearchContext`. With no source, the palette searches commands only and its trigger reads "Search commands…".

## What update merges

- `src/components/app-shell.tsx` and `src/components/commands.ts`, if you edited them. Keep your edits, add the context provider and take the new id rule.

## What you do

Nothing. A source you add answers `GET <path>?q=<text>&limit=5` with `{ results: [{ id, title, subtitle?, to }] }` and returns only the signed-in user's own records.

## Verify

```sh
pnpm typecheck
```
