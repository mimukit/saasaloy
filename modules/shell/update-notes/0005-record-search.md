---
title: The shell gains the record search contract between an app and the command palette
when:
  installed:
    - shell
---

## What update does

The update writes `packages/ui/src/lib/shell/record-search.ts`. It holds the types `RecordSearchSource` (`{ id, label, path }`), `RecordResult` (`{ id, title, subtitle?, to }`) and `RecordSearch`, the `RecordSearchContext` an app provides around its shell, and `useRecordSearch()`, which the `command` palette reads. With no provider, `useRecordSearch()` returns `null` and the palette searches commands only.

## What update merges

Nothing. The file is new.

## What you do

Nothing. The `admin` and `app` updates provide the context.

## Verify

```sh
pnpm typecheck
```
