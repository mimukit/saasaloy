import type { Db } from "@repo/db/client";
import type {
  Renewal,
  RenewalPayment,
  RenewalPayments,
} from "@repo/subscription";

import { subscriptionPayments } from "./subscription-payments.generated";

// How the subscription routes reach the `payment` capability without importing it. A project
// may install `subscription` alone, so the code that names `@repo/payment` lives in
// `../subscription-payment-renewals.ts`, which ships only beside `payment` and registers
// itself in the `subscription.payments` table.

export interface SubscriptionPayments {
  /** What a renewal calls, on this request's client. */
  client(env: object, db: Db): RenewalPayments;
  payment(db: Db, paymentId: string): Promise<RenewalPayment | undefined>;
  unsettled(
    db: Db
  ): Promise<{ payment: RenewalPayment; renewalId: Renewal["id"] }[]>;
}

const registered: readonly SubscriptionPayments[] = subscriptionPayments;

/** The registered implementation, or `undefined` when `payment` is not installed. */
export function paymentsForRenewal(): SubscriptionPayments | undefined {
  return registered[0];
}
