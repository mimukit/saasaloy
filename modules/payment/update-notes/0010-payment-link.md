---
title: A link opens one payment on the Payments screen
when:
  installed:
    - payment
---

## What update does

- `/payments?payment=<id>` opens that payment's panel, also when the list does not show the payment. The status chip stays on Submitted.
- The address is now the panel's only state. A row click writes `payment`, and a close, an outside click or a status chip clears it. Each one replaces the history entry, as `/users` does. Your own search keys stay.
- An id the api does not know opens a "Payment not found" panel. A malformed value is dropped.
- With `e2e` installed, `packages/e2e/specs/payment-link.spec.ts` is new.

## What update merges

- `apps/admin/src/routes/payments.tsx`, if you edited it. If you added a `payment` search key or a `selectedId` state of your own, take the new `paymentsSearch` schema and the `Route.useSearch()` read, and delete `setSelectedId`. If a link should also move the list, keep your first value for `status`.
- `apps/admin/src/extend/payments.ts` is yours and stays as it is. Only its example comment changed.

## What you do

If `paymentsSearchExtension` declares a `payment` key, delete the key. The screen has its own now. A key you keep wins over the screen's, so it must still be an optional string.

## Verify

```sh
pnpm typecheck
pnpm e2e payment-link
```

Open `/payments?payment=<id>` with the id of a settled payment. Its panel opens beside the review queue. Close it: the address reads `/payments`.
