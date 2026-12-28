---
title: A plan can renew through the payment capability, and SubscriptionStore grows
---

A plan with a `price` and `renewal: "payment"` renews when the subscriber pays for each period through `payment`. A plan that a vendor such as Stripe bills does not change. The `SubscriptionStore` port has new required methods, so a store or a test fake of your own must add them.

## What update does

- `packages/subscription` gains `src/renewal.ts`, `src/payment-listener.ts` and `src/jobs/renewal-due.ts`. `PlanConfig` takes `price` and `renewal`.
- `packages/db/src/schema/subscription.ts` gains the table `subscription_renewals` and the nullable column `subscriptions.provider`.
- `apps/api` gains `POST /subscription/renew` and `POST /subscription/renew/submit`. With `payment` installed it also gains `src/subscription-payment-renewals.ts` and a row in `packages/payment/src/listeners.generated.ts`.
- The queue gains the job `subscription.renewal-due`, daily at 02:00 UTC. It does nothing in a project with no `renewal: "payment"` plan.
- The subscription screen gains a Renewal card, which shows only for such a plan.
- `config.subscription.renewalWindowDays` is new, 7 by default.

## What update merges

`packages/subscription/src/plans.ts`, `packages/subscription/src/subscription.ts`, `apps/api/src/subscription-store.ts`, `apps/api/src/routes/subscription.ts` and `apps/admin/src/routes/subscription.tsx`, if you edited them. Keep your plans.

## What you do

1. Generate and apply the migration. It must hold one `CREATE TABLE`, one `ADD COLUMN` and two indexes, and no `DROP`:

   ```sh
   pnpm --filter @repo/db db:generate
   ```

2. Find every object of your own that implements the port, and add the new methods: `findSubscription`, `lockSubscription`, `renewalsDue`, `insertRenewal`, `findRenewal`, `latestRenewal`, `updateRenewal`, `renewalPayment` and `unsettledRenewals`:

   ```sh
   git grep -n "SubscriptionStore" -- apps packages
   ```

   A test fake that renews nothing answers `undefined`, `[]` or `false` from each one. `lockSubscription` must return the row, because the lockout job reads it again before it locks.

3. If you wrote a subscription provider that never charges for a next period, set `renewsByPayment: true` on it. Leave it out for a vendor that bills on its own schedule.

## Verify

```sh
pnpm typecheck
```

`pnpm typecheck` passes. A port object with a missing method fails it with `Property 'lockSubscription' is missing`.
