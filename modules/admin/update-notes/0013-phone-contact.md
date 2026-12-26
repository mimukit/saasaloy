---
title: The admin shows a phone sign-up by its phone, and owns contact.ts
---

## What update does

- `apps/admin/src/lib/contact.ts` moves from `auth-phone` to `admin`. The path, `contactOf()` and `placeholderPhone()` stay the same, so an import of `@admin/lib/contact` needs no change. A project without `auth-phone` gets the file now.
- A new file, `apps/api/src/lib/contact.ts`, holds the same code for the api.
- Each screen that names an account shows `+<digits>` in place of the placeholder email `<digits>@phone.invalid`: Users, Members, Activity, the account menu and the access-denied screen in `admin`, and the `payment`, `teams` and `multitenant` screens. The Users panel labels it "Phone".
- `GET /admin/users/search` returns the phone in `subtitle`, and in `title` for a user with no name. A query of `+<digits>` finds the account.
- `initialsOf` in `packages/ui/src/lib/shell/initials.ts` returns the last two digits of a name that is a phone number, such as `01` for `+8801700000001`. Before, the avatar showed `+`. The customer app uses the same function.

## What update merges

- `apps/admin/src/lib/contact.ts`, if you edited it. Keep your edits, and make the same change in `apps/api/src/lib/contact.ts`.
- `apps/admin/src/routes/users.tsx`, `members.tsx` and `activity.tsx`, `apps/admin/src/components/app-shell.tsx` and `access-denied.tsx`, if you edited them. Keep your edits and take the `contactOf` calls.
- `apps/admin/src/routes/payments.tsx` and the teams and roles workspaces under `apps/admin/src/components/`, if you edited them. Keep your edits and take the `contactOf` calls.
- `apps/api/src/routes/admin-users.ts` and `packages/db/src/repositories/record-search.ts`, if you edited them. Keep your edits, and take the `contactOf` calls and the placeholder match.

## What you do

In a screen of your own that prints `user.email`, call `contactOf(user.email)` from `@admin/lib/contact`.

If `apps/admin/src/lib/contact.ts` or `apps/api/src/lib/contact.ts` is a file you wrote yourself, the update reports a conflict on it. Move your code to another name first.

## Verify

```sh
pnpm typecheck
pnpm test
```

With `auth-phone` installed, open `/users` in the admin. A phone sign-up shows its phone in the Email column and its last two digits in the avatar. No list, panel or menu names the account by `@phone.invalid`. The "What changed" table on Activity still prints a stored value as it is.
