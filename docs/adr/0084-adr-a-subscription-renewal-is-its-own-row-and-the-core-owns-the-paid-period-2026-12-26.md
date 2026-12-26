# 0084: A subscription renewal is its own row, and the core owns the paid period

[ADR 0045](0045-adr-billing-becomes-subscription-and-one-time-payments-get-a-payment-capability-2026-10-20.md) says that `subscription` renews a plan through the installed `payment` provider when the vendor has no subscription object. SSLCOMMERZ, bKash and a manual transfer are the cases. Issue [#216](https://github.com/mimukit/saasaloy/issues/216) builds that. [ADR 0034](0034-adr-billing-tables-are-a-projection-of-the-vendors-record-2026-09-08.md) says that `subscriptions` is a projection of the vendor's record. Here no vendor has a record, so three questions were open: where the quote lives, who may write the period, and which rows renew this way.

**Each attempt to renew is one `subscription_renewals` row.** It fixes the plan, the interval, the price and the due date before the payment exists, and `payments.reference_id` holds its id with `reference_type = "subscription"`. A partial unique index allows one `open` row per subscription. That index, and not a read, stops two requests from opening two payments for one period.

**A paid renewal is a `payment.succeeded` event whose id is the payment id.** `applyEvent` stays the only writer of `subscriptions`. The event carries no projected row. `applyEvent` locks the subscription row, reads the payment again from the `payments` table, and computes the new period from the locked row. A payment therefore extends once however often it is reported, and a cancel that read the old row cannot undo the extension.

**On a live row that renews by payment, the core owns the status, the period and the lockout clock.** A provider's event may still change the plan, the interval and the cancel flag. `subscription-console` starts a new free period on every plan change, which is right for a simulated vendor and wrong for a period somebody paid for.

**A plan change never creates paid time.** A dearer plan starts at once and shortens the time that is left, so the time is worth the same money: 30 days at 499 become 15 days at 998. A cheaper plan never lengthens the time, because it may have been free, so a move down waits until renewal opens. Going down and up again inside that window of 7 days can still cost a few days. A live row cannot move to a plan that renews another way, or to one in another currency. While a payment is under review the plan is held, by the route and again by `applyEvent` under the row lock.

**A row renews by payment only when its plan and its provider both say so.** The plan sets `renewal: "payment"`. The provider sets `renewsByPayment: true`, which means that it never charges for a next period itself. The core records the provider on the row in `subscriptions.provider`. Without the second half, a Stripe subscriber on a plan that is later switched to `renewal: "payment"` would pay twice. A row with no recorded provider never renews by payment.

## Status

accepted. Adds to ADR 0034 and ADR 0045, and changes neither for a vendor that bills on its own.

## Considered Options

- **`payments.reference_id` holds the subscription id, with no new table.** Rejected. The quote then has no home, so a price or plan change under an open payment cannot be told apart, and nothing in the database refuses a second open payment.
- **`subscription` depends on `payment`.** Rejected. A project that sells through Stripe would gain three tables and a staff queue that it never uses. The `payment` half ships with `when: { installed: ["payment"] }`.
- **The event carries the new period.** Rejected. The period would be computed from a row that another event can change before the write.
- **A payment for a changed plan or an ended subscription still extends.** Rejected. The subscriber did not buy that period. The renewal becomes `refused`, the error log names the payment, and staff refund it.

- **A plan change keeps the paid date whatever the new plan costs.** Rejected. A subscriber could pay for the cheapest plan each month and then move to the dearest.
- **A plan change waits until the period ends.** Rejected. It blocks an upgrade from a subscriber who wants to pay more.

## Consequences

- **The first period is not charged.** Checkout belongs to the subscription provider, and `subscription-console` charges nothing. A project that must collect the first payment uses a trial, or waits for a follow-up.
- **A refund does not shorten a period.** Staff who refund an applied renewal also cancel the subscription.
- **A payment that was replaced and is paid anyway buys its own period.** Money that arrived is never dropped.

## References

Issue [#216](https://github.com/mimukit/saasaloy/issues/216). Plan: [`0073-plan-payment-and-subscription-capabilities-2026-10-20.md`](../plans/0073-plan-payment-and-subscription-capabilities-2026-10-20.md), Phase 6. Code: `modules/subscription/files/src/renewal.ts`, `modules/subscription/files/src/subscription.ts` (`applyEvent`), `modules/subscription/files/src/jobs/renewal-due.ts`, `modules/subscription/files/api/subscription-payment-renewals.ts`. Tests: `modules/subscription/files/src/renewal.test.ts`, `modules/subscription/files/api/subscription-renewal.vitest.ts`.
