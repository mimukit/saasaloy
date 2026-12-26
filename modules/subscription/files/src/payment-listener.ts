import { enqueueSubscriptionEvent } from "./enqueue";
import { RENEWAL_REFERENCE_TYPE, renewalPaidEvent, subjectOf } from "./renewal";
import type { SubscriptionStore } from "./subscription";

// The `payment` listener that turns a renewal payment's result into a subscription event. It
// is registered in the `payment.listeners` table when both modules are installed.
//
// The listener only filters. `apps/api/src/subscription-store.ts` registers the handler,
// because a staff confirm runs listeners inside a transaction that can still roll back: the
// work has to wait for the commit, and only the api knows how to wait.
//
// The types are structural, so this package does not import `@repo/payment`.

/** One payment status change, as the payment core reports it. */
export interface RenewalPaymentChange {
  payment: { id: string; referenceType: string; referenceId: string };
  to: string;
}

export type RenewalPaymentHandler = (
  change: RenewalPaymentChange
) => Promise<void>;

let handler: RenewalPaymentHandler | undefined;

/** Register the handler. The api calls this once at module load. */
export function setRenewalPaymentHandler(
  next: RenewalPaymentHandler | undefined
): void {
  handler = next;
}

/** The listener, as its `payment.listeners` row registers it. */
export function renewalPaymentListener(): (
  env: object,
  change: RenewalPaymentChange
) => Promise<void> {
  return async (_env, change) => {
    if (
      change.payment.referenceType !== RENEWAL_REFERENCE_TYPE ||
      !["cancelled", "failed", "successful"].includes(change.to)
    ) {
      return;
    }
    if (!handler) {
      throw new Error(
        `subscription: no renewal payment handler is registered, so renewal ${change.payment.referenceId} did not move. apps/api/src/subscription-store.ts registers it; import it from the Worker entry.`
      );
    }
    await handler(change);
  };
}

/**
 * The work behind the listener, once the change is committed. A success goes through the
 * queue to `applyEvent`. A failure closes the attempt, so the subscriber can start another;
 * the subscription itself is left alone and runs past due as before.
 */
export async function settleRenewalPayment(
  store: SubscriptionStore,
  change: RenewalPaymentChange
): Promise<void> {
  const renewal = await store.findRenewal(change.payment.referenceId);
  if (!renewal) {
    return;
  }
  if (change.to !== "successful") {
    // A late verdict on a replaced attempt finds it closed already and changes nothing.
    await store.updateRenewal(renewal.id, ["open"], {
      paymentId: change.payment.id,
      reason: "payment_failed",
      status: "closed",
    });
    return;
  }
  const row = await store.findSubscription(renewal.subscriptionId);
  if (row) {
    await enqueueSubscriptionEvent(
      renewalPaidEvent(subjectOf(row), renewal.id, change.payment.id)
    );
  }
}
