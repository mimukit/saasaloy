---
title: A person's API keys get a page in the app's Settings
when:
  installed:
    - app
---

This note needs `app/0004-settings-frame`. Apply it first.

## What update does

With the `app` module installed, the app's Settings frame lists an API keys page at `/api-keys`. It lists the signed-in person's own keys, creates a key with a name and a scope from `API_KEY_SCOPES`, shows the new key once, and revokes a key. Every call goes through the auth client's `apiKey.*` endpoints on `/auth`, which answer for the session user only.

The update writes `apps/app/src/routes/api-keys.tsx`, and the module's new `app.settings` row goes into `apps/app/src/components/settings.generated.ts`. Without `app`, nothing changes.

## What update merges

Nothing.

## What you do

If your project has its own route at `/api-keys` in `apps/app`, rename it before you run the update.

## Verify

```sh
pnpm typecheck
```

Open `/settings` in the app and pick API keys.
