# QA Plan: The admin names a phone sign-up by its phone

_Generated 2026-12-26 · against `47ed2181c9aad8885b10a1e2e60f5ba10d46efb2` (clean) · covers issue #294_

## Summary

- An account with the placeholder email `<digits>@phone.invalid` shows as `+<digits>` on every admin screen that names an account.
- An avatar for a name that is a phone number shows the last two digits, where it showed `+`.
- `admin` owns `apps/admin/src/lib/contact.ts`, `auth-phone` no longer ships it, and an update keeps a file the project already has there.

## Test cases at a glance

There is no manual case. Each pass condition is text on a page, command output or a file on disk, and the agent ran each check.

## Automated verification (by AI agent)

_The browser project is a scaffold with `admin`, `auth-phone`, `payment`, `multitenant`, `ecommerce` and `app`, on its own Postgres. The seeded account `+12025550101` was made an admin, `+12025550102` got an empty name, and both joined one organization. The browser project ran at the first commit of the branch. The later commits change only a comment, a `seed` flag and docs._

```sh
pnpm gate
```

```sh
node scripts/scaffold-check.ts --modules=admin,app,auth-phone,sms-console,kv-memory,storage-memory,payment,payment-console,multitenant,command,email-console,ecommerce
```

- ✅ C1 · `contact.test.ts` → a placeholder gives `+<digits>`, a real email and a near miss stay as they are
- ✅ C2 · `/users` table and panel → `+12025550101` and `+12025550102`, the panel label reads "Phone", no `phone.invalid` in the page text, titles or inputs
- ✅ C3 · `/payments` panel of a successful and of a failed payment → the phone in User and in History, no `phone.invalid`
- ✅ C4 · `/members`, its panel and its search for `+1202555` → one row, the phone
- ✅ C4 · `/activity` and its panel, the account menu, the access-denied screen, `/teams` → the phone
- ✅ C4 · `/roles` → the phone, with `command` removed from the project. With `command` installed the page fails in development with `shell.table-next-row is declared twice`, because it mounts two `DataTable`s. This branch does not change that.
- ✅ C4 · the palette, query `+12025550102` → one user with the phone, and Enter opens `/users?user=<id>`
- ✅ C5 · avatars on `/users` → `01` and `02`. The new `initials.test.ts` case failed before the change with `+`
- ✅ C6 · `scaffold:check` with 28 modules, `auth-phone` included → `pnpm check` passes
- ✅ C6 · `scaffold:check` with the default 15 modules, no `auth-phone` → `pnpm check` passes
- ✅ C6 · `saasaloy remove auth-phone` after the update → `apps/admin/src/lib/contact.ts` stays
- ✅ C7 · a project made from the modules on `main`, then `saasaloy update` → no conflict
- ✅ C7 · a project with a hand-written `contact.ts` that exports the same two functions and one more, then `saasaloy update` → "kept", the file is byte-identical
- ✅ Each step of `pnpm gate` → passes. The CLI suite ran with a 30 second test limit, because two `apply-run.test.ts` cases passed the 5 second limit on a box at load 17.

The two scaffold checks ran before the `seed` flag and its comment were added. Those change no code that a project compiles.

## Not covered / needs human judgment

- The mobile app still prints the raw email. It is outside issue #294.
