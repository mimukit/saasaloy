---
title: The admin sign-in names a banned account in your own words
when:
  installed:
    - admin
---

## What update does

- `apps/admin/src/routes/login.tsx` shows `adminAuth.errors.banned` when the api answers `BANNED_USER`, in place of Better Auth's "contact support". The api sends that code only after a correct password, to an account that may open the admin app, so a wrong password still reads "Invalid email or password".
- `packages/ui/src/content/admin-auth.ts` is new and holds the message. The file is yours after this update: `saasaloy update` never changes it.
- With `e2e` installed, `packages/e2e/specs/admin-banned.spec.ts` is new.

## What update merges

- `apps/admin/src/routes/login.tsx`, if you edited it. Keep your edits and take the `BANNED_USER` branch.

## What you do

If your project already has `packages/ui/src/content/admin-auth.ts`, the update leaves it alone. It must export `adminAuth` with the string `errors.banned`, or `pnpm typecheck` fails. Change the message there if your members get access back another way.

## Verify

```sh
pnpm typecheck
pnpm e2e admin-banned
```
