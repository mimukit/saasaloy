---
title: The storefront client knows a settled payment
---

This note goes with `payment/0009-settle-at-create`, which adds the `settled` kind to `PaymentNext`.

## What update does

- `packages/ecommerce/src/client.ts` adds `{ kind: "settled" }` to `ShopNext`.
- `apps/api/src/routes/ecommerce.ts` changes one comment.

The checkout and "Pay again" already open the order page for every kind except `redirect`, so they handle a settled payment with no change. The payment listener confirms the order when the payment settles.

## What update merges

- `packages/ecommerce/src/client.ts`, if you edited it. Keep your edits and take the new kind.

## What you do

If your own storefront code switches on `next.kind` with no default case, add a `settled` case that opens the order page.

## Verify

```sh
pnpm typecheck
```
