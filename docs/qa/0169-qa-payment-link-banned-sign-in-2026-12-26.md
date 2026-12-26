# QA Plan: A link opens one payment, and the admin sign-in names a banned account

_Generated 2026-12-26 · against `693e9372881645148135f532b89f3f84b32bd462` (clean) · covers issue #296_

## Summary

- `/payments?payment=<id>` opens that payment's panel in the admin, also when the list does not show the payment.
- The admin sign-in shows `adminAuth.errors.banned` for the code `BANNED_USER`, from `packages/ui/src/content/admin-auth.ts`.

## Test cases at a glance

| ID | Case | Who |
| --- | --- | --- |
| M1 | The ban message and the "Payment not found" panel read well | human |

## Automated verification (by AI agent)

_The browser checks ran in a generated project with `admin`, `payment-console` and `e2e`, on its own ports and its own Postgres container._

```sh
pnpm gate
SCAFFOLD_DATABASE_SERVER=postgres://postgres:postgres@127.0.0.1:<free port>/postgres pnpm scaffold:check
SCAFFOLD_DATABASE_SERVER=postgres://postgres:postgres@127.0.0.1:<free port>/postgres pnpm scaffold:check --modules=payment-console,payment-manual,e2e
# in the generated project
E2E_SERVE=built pnpm e2e
```

- ✅ C1 · the link to a successful payment opens its panel beside the Submitted list → `payment-link.spec.ts`
- ✅ C2 · an unknown id shows "Payment not found", and a malformed id shows no panel → `payment-link.spec.ts`
- ✅ C2 · with no session, the link goes to the sign-in, the browser sends no payment request, and the api answers 401. After the sign-in, the link opens the panel → headless Chromium and `curl`
- ✅ C2 · a read that answers 500 shows "Payment did not load", and Try again opens the payment → headless Chromium
- ✅ C3 · Back and Forward show the payment the address names, and a dialog open on one payment closes → `payment-link.spec.ts`
- ✅ C4 · the close button and an outside click close the panel and clear `payment` → `payment-link.spec.ts`
- ✅ C4 · the same at 390 px, where Escape closes the sheet → headless Chromium
- ✅ C5 · a status chip clears the link → `payment-link.spec.ts`
- ✅ C5 · with a `method` key in `paymentsSearchExtension`, a close leaves `/payments?method=bkash` → headless Chromium
- ✅ C6 · the sign-in shows the ban message and not Better Auth's words → `admin-banned.spec.ts`, and once against the running api with a banned admin
- ✅ C7 · a banned account with a wrong password gets 401 `INVALID_EMAIL_OR_PASSWORD`, the same status and body as an unknown address, on `/auth` and `/admin/auth` → `auth.test.ts` in the generated project, and `curl` against the running api
- ✅ C7 · a banned client account with the correct password gets that same answer on `/admin/auth` → `auth.test.ts`
- ✅ the 5 browser tests of `payment-link.spec.ts` and `admin-banned.spec.ts` fail on the screens from `main`
- ✅ the full `pnpm e2e` run in built mode → 17 of 17 pass
- ✅ `pnpm gate` and both `pnpm scaffold:check` runs pass

The headless Chromium checks, the `curl` checks and the `scaffold:check` runs came before the last commit, which only gives the Reject and Refund dialogs a React key.

## Manual cases

### M1 · The words

1. Sign in to the admin as a banned admin.
2. Open `/payments?payment=nope` as an admin.

**Expected:** the ban message tells the person who can help. The panel tells the person that the link is wrong.

## Not covered / needs human judgment

- `admin-banned.spec.ts` replaces the api's answer, because the seed holds no banned admin. `auth.test.ts` covers the api half.
