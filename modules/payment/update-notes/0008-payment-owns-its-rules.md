---
title: Payment exports its review rule and its row conversion
---

## What update does

- `packages/payment/src/define.ts` exports `isReviewable(payment)`: true for a `submitted` payment, or a `pending` payment that takes no submission (ADR 0061). `confirm` and `reject` take their status check from it, so they accept and refuse the same payments as before. `packages/payment/src/index.ts` re-exports it.
- `takesNoSubmission(payment)` and `isReviewable(payment)` take any object with the fields they read (`providerData`, and `status` for `isReviewable`), so a caller with a partial payment needs no cast.
- `apps/api/src/payment-store.ts` exports `toPayment(row)`, which turns a `payments` row into a `Payment`. The staff queue's `reviewable` flag comes from `isReviewable`.
- `paymentErrorStatus` in `apps/api/src/routes/payment.ts` keeps its map. Only its JSDoc changes.

## What update merges

- `packages/payment/src/define.ts`, `packages/payment/src/index.ts`, `apps/api/src/payment-store.ts` and `apps/api/src/routes/payment.ts`, if you edited them. Keep your edits and take the new exports.

## What you do

If your own code casts a `payments` row to `Payment` with `as unknown as Payment`, call `toPayment(row)` from `apps/api/src/payment-store.ts`. If it writes its own `reviewable` expression, call `isReviewable(payment)` from `@repo/payment`.

## Verify

```sh
pnpm typecheck
pnpm test
```

Open `/payments` in the admin. A submitted payment and a pending cash on delivery payment show Confirm and Reject. A pending bKash payment shows neither.
