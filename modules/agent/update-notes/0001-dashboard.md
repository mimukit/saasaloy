---
title: Agents shows on the app dashboard
---

This note needs `app/0006-dashboard`. Apply it first.

## What update does

The Agents `app.nav` row shows on the app dashboard as "Open agents" (`G A`). The CLI writes it into `apps/app/src/components/nav.generated.ts`.

## What update merges

Nothing. The table file is generated in full on every run.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
```

Open the app dashboard. "Open agents" opens `/agents` on click and on `G A`.
