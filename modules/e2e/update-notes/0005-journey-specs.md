---
title: Each feature module ships its own journey spec
---

## What update does

- `waitlist.spec.ts`, `admin-login.spec.ts` and `admin-unauthenticated.spec.ts` now belong to `waitlist` and `admin`. A project with those modules keeps the files. A project without one of them loses its spec, which never ran there.
- `auth`, `teams`, `api-keys-user`, `subscription`, `storage` and `feature-flags` each add one spec under `packages/e2e/specs/`.
- `packages/e2e/lib/` gets `axe.ts`, with `expectAccessible(page)`, and `session.ts`, with `signInAdmin(page)`. `packages/e2e/package.json` gets `@axe-core/playwright`.

## What update merges

`packages/e2e/lib/project.ts`, if you added a tag to `SPEC_TAGS`. Keep your tags and take the new ones. Any spec you edited: keep your edits and take the `expectAccessible` line.

## What you do

1. Run `pnpm install`.
2. With `storage`, `file-uploads` and `storage-memory`, set `STORAGE_PROXY_URL` in `packages/env/.env` to the api's origin, `http://localhost:4000`, and run `pnpm env:setup`. The browser uploads through the api under that provider.
3. If `expectAccessible` fails on your own theme, fix the colour it names. It lets one pair of the default theme through, muted text on a muted surface, and `lib/axe.ts` says how to end that.

## Verify

```sh
pnpm --filter @repo/e2e typecheck
pnpm e2e
```

The list names one spec for each installed module above, and every spec passes.
