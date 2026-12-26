---
title: A unit test can import the admin api client with no `.env`
---

## What update does

- `apps/admin/src/lib/auth.ts` no longer throws on import when `PUBLIC_API_URL` is unset. The first use of `apiBaseUrl`, `auth` or `api` throws the same error, which names the key. With the key set, `apiBaseUrl` is the same plain string as before, so every import of it keeps working.
- `apps/admin/src/main.tsx` calls `adminEnv()` before it renders. An unset key still stops the app at start, with the key's name in the console.
- With testing on, `apps/admin/src/lib/auth-env.test.ts` is new and covers both cases.

## What update merges

- `src/lib/auth.ts` and `src/main.tsx`, if you edited them. Keep your edits. Take the new `apiBaseUrl` and `auth` exports together with the `adminEnv()` call in `main.tsx`: without that call, an unset key shows as an error on the first screen instead of at start. If you pass more arguments to `createAdminClient`, pass them in the new `createAdminClient(apiBaseUrl)` call too.

## What you do

Nothing is required. A test that mocks `@admin/lib/auth` only to get past the missing key can drop the mock. A file of your own that calls `adminEnv()` at module scope still fails on import with no `.env`, so move that call into a function.

## Verify

```sh
pnpm typecheck
pnpm test
```
