---
title: The order SMS carries an idempotency key
---

This note needs `sms/0003-idempotency-key`, which adds `idempotencyKey` to `SmsMessage`. Apply it first, or `pnpm typecheck` fails on the new field.

## What update does

`notifyBuyer` in `apps/api/src/lib/ecommerce/order-flow.ts` sends `order-<order.id>-<status>` as the message's `idempotencyKey`. A status is entered once, so a repeated move to it sends one SMS under a provider that reads the key, such as `sms-growaloy`. Every other provider ignores the key. `notifyBuyer` still does not retry, and a failed send still never fails the move.

With testing on, `apps/api/src/lib/ecommerce/orders.test.ts` gets a test that reads the key.

## What update merges

- `apps/api/src/lib/ecommerce/order-flow.ts`, if you edited it. Keep your edits and take the key in the `send()` call.

## What you do

Nothing beyond the merge. If your own code sends an order SMS, build its key from `order.id`, never from the order number: the number is a per-deployment serial, and two deployments that share one SMS vendor account collide on it.

## Verify

```sh
pnpm typecheck
pnpm test
```

Move a test order to `confirmed`. One SMS goes out.
