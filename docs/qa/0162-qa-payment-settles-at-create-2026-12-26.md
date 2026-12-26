# QA Plan: A provider settles a payment at create

_Generated 2026-12-26 · against `06ce9b54cc000a61c18d798ce8c3e759d9cd0466` (clean) · covers issue #332_

## Summary

- A payment provider can return an `outcome` from `create`. The core moves the row out of `pending` in the same store call, writes the event and calls the listeners.
- `PaymentNext` has a fourth kind, `{ kind: "settled" }`, and the storefront client of `ecommerce` knows it.
- A provider that returns no `outcome` behaves as before.

## Test cases at a glance

There is no manual case. No shipped provider returns an outcome, so no screen changes. Each pass condition is a row, an API answer or command output.

## Automated verification (by AI agent)

```sh
node --import ./scripts/ts-resolve-hook.ts --test modules/payment/files/src/define.test.ts
node scripts/scaffold-check.ts --modules=admin,app,agent,api-keys-user,auth-phone,sms-console,kv-memory,storage-memory,payment,payment-console,payment-manual,payment-bkash,payment-sslcommerz,multitenant,email-console,ecommerce
```

- ✅ C1 · a `successful` outcome → `next` is `settled`, the row is `successful` with `settledAt`, two events and two listener calls. The case failed before the change.
- ✅ C2 · no `settledAmount` → settles on `amount`. An outcome's own amount, transaction ID and provider data are written.
- ✅ C2 · a `settledAmount` of -1, 0, 10.5, NaN, null or a string → `provider_error`, and the row closes as `failed` with no settled amount.
- ✅ C3 · the row left `pending` during `create` → `conflict`, and the first status stands with no extra event.
- ✅ C4 · no `outcome` → the row stays `pending` with one event, and `next` is unchanged. The case passes with and without the change.
- ✅ C5 · a listener throws → the payment stays `successful` and `create` succeeds.
- ✅ C6 · a `failed` outcome → the row is `failed`, with no settled amount and no `settledAt`.
- ✅ Two creates → two payments. A repeat of one transaction ID answers `duplicate_transaction`, and its row closes as `failed`. The same case passes over real Postgres inside an open transaction.
- ✅ `settled` with no `outcome` → `provider_error`, and the row closes as `failed`.
- ✅ C7 · checkout over real Postgres with a temporary provider that settles → the answer carries `settled`, a `confirmed` order and a `successful` payment. With a `failed` outcome the order stays `placed`, the order page offers "Pay again", and a settled second payment confirms it. This test was temporary and ran before the rebase onto `49d9cab6`; the rebase brought in no payment core or ecommerce change.
- ✅ C8 · the new `define.ts` and `provider.ts` merged into a copy of the primeshopr files → `provider.ts` has no conflict, `define.ts` has two, both in `create()`. With the template's side taken in both, its 246 payment tests and its typecheck pass.
- ✅ A scaffold with 34 modules → `pnpm check` passes, 761 api tests included.
- ✅ Each step of `pnpm gate` → passes.

## Not covered / needs human judgment

- No real provider that settles at create ships in this repo, so none ran against a real vendor.
