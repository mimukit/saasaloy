---
title: Agents shows on the app dashboard
---

This note needs `app/0006-dashboard`. Apply it first.

## What update does

The Agents `app.nav` row shows on the app dashboard as "Open agents" (`G A`). The CLI writes it into `apps/app/src/components/nav.generated.ts`.

`apps/app/src/routes/agents.tsx` caches its key list under `["api-keys", "agents"]`, not `["api-keys"]`, and a create or revoke invalidates the `["api-keys"]` prefix. The API keys settings page from `api-keys-user` lists the same keys in another shape under `["api-keys", "settings"]`, so the two pages no longer read each other's cache.

## What update merges

`apps/app/src/routes/agents.tsx`, if you edited it. Keep your edits and take the new query key and the prefix invalidation. The table file is generated in full on every run.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
```

Open the app dashboard. "Open agents" opens `/agents` on click and on `G A`.
