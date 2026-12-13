---
title: The shop takes its payment rules from the payment module
---

This note needs `payment/0008-payment-owns-its-rules`. Apply it first.

## What update does

- `apps/api/src/lib/ecommerce/order-flow.ts` deletes `asPayment`. `paymentView` takes a `Payment`, and `staffOrderView` and `buyerOrderView` turn each `payments` row into one with `toPayment` from `apps/api/src/payment-store.ts`. A payment's `reviewable` flag comes from `isReviewable` in `@repo/payment`.
- `apps/api/src/routes/ecommerce.ts` calls `toPayment` in the checkout and "Pay again" routes in place of an `as unknown as` cast.
- `apps/api/src/lib/ecommerce/payment-listener.ts` calls `takesNoSubmission` with no cast.
- `apps/api/src/lib/ecommerce/http.ts` deletes `PAYMENT_STATUS`. `shopError` answers a `PaymentError` with the status from `paymentErrorStatus` in `apps/api/src/routes/payment.ts`, so the shop and the payment routes give one code the same status.
- `apps/web/src/components/shop/OrderPage.tsx` renames its payment status label map to `PAYMENT_STATUS_LABEL`. The labels do not change.

## What update merges

- `apps/api/src/lib/ecommerce/order-flow.ts`, `apps/api/src/lib/ecommerce/payment-listener.ts`, `apps/api/src/lib/ecommerce/http.ts`, `apps/api/src/routes/ecommerce.ts` and `apps/web/src/components/shop/OrderPage.tsx`, if you edited them. Keep your edits and take the payment imports.

## What you do

If your own code calls `paymentView` with a `payments` row, pass `toPayment(row)` instead.

## Verify

```sh
pnpm typecheck
pnpm test
```

Open an order with a pending cash on delivery payment in the admin. The payment shows Confirm and Reject.
