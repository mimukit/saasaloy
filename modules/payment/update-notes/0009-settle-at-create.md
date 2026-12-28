---
title: A provider can settle a payment at create
---

## What update does

- `packages/payment/src/provider.ts` adds a fourth `PaymentNext` kind, `{ kind: "settled" }`, for a payment that leaves the payer nothing to do. `CreateResult` gains an optional `outcome`, a `PaymentOutcome` without `paymentId`.
- `packages/payment/src/define.ts` applies that outcome in `create()`: a conditional move out of `pending`, a `payment_events` row and the listeners. A `successful` outcome with no `settledAmount` settles on the payment's `amount`. A row that already left `pending` answers `conflict`.
- `create()` refuses two answers with `provider_error` and closes the row as `failed`: an outcome whose `settledAmount` is not a whole number of minor units received, and `settled` with no `outcome`. An outcome whose transaction ID another payment holds answers `duplicate_transaction` and closes the row too.
- With testing on, `packages/payment/src/define.test.ts` covers the outcome at create, `packages/payment/src/testing/contract.ts` accepts `settled` and fails the two answers the core refuses, and `apps/api/src/payment-store.test.ts` gets two tests over Postgres.

A provider that returns no `outcome` behaves as before. No shipped provider returns one.

## What update merges

- `packages/payment/src/define.ts` and `packages/payment/src/provider.ts`, if you edited them. If your project already carries its own version of this change, take the template's `create()` block and keep your other edits.

## What you do

If your own code switches on `next.kind` with no default case, add a `settled` case: show the result, and read `payment.status` first, because the verdict may be `failed`.

## Verify

```sh
pnpm typecheck
pnpm test
```
