import type { Db } from "@repo/db/client";
import { payments } from "@repo/db/schema/payment";
import { subscriptionRenewals } from "@repo/db/schema/subscription";
import { PaymentError, checkReturnUrl, createPayment } from "@repo/payment";
import type { PaymentEnv } from "@repo/payment";
import { RENEWAL_REFERENCE_TYPE, SubscriptionError } from "@repo/subscription";
import type { RenewalPayment, SubscriptionErrorCode } from "@repo/subscription";
import { and, eq, inArray, or } from "drizzle-orm";

import type { SubscriptionPayments } from "./lib/subscription-payments";
import { createPaymentStore, withPaymentStore } from "./payment-store";

// The `payment` half of a subscription renewal, and the only subscription file that imports
// `@repo/payment`. It ships when both modules are installed.

/** Cash on delivery. A subscription delivers no parcel, so nobody could collect it. */
const NOT_FOR_RENEWAL = new Set(["cod"]);

const CODES: Partial<Record<PaymentError["code"], SubscriptionErrorCode>> = {
  conflict: "conflict",
  declined: "card_declined",
  duplicate_transaction: "conflict",
  invalid_request: "invalid_request",
  method_unavailable: "invalid_request",
  not_found: "not_found",
  rate_limited: "rate_limited",
};

/** Run one payment call on this client, with its error in the subscription's own words. */
async function call<T>(db: Db, body: () => Promise<T>): Promise<T> {
  try {
    return await withPaymentStore(createPaymentStore(db), body);
  } catch (error) {
    if (error instanceof PaymentError) {
      throw new SubscriptionError(
        CODES[error.code] ?? "provider_error",
        error.message,
        {
          cause: error,
          providerCode: error.providerCode ?? error.code,
          retryable: error.retryable,
        }
      );
    }
    throw error;
  }
}

/**
 * The return url, when `payment` accepts it. `PAYMENT_APP_URL` names the shop's origin in a
 * project that also sells orders, and the subscription screen may sit on another one. The
 * payer then finishes on the provider's own page, which beats refusing the renewal.
 */
function returnUrlFor(env: PaymentEnv, url: string | undefined) {
  if (url === undefined) {
    return {};
  }
  try {
    return { returnUrl: checkReturnUrl(env, url) };
  } catch {
    return {};
  }
}

const columns = {
  amount: payments.amount,
  id: payments.id,
  referenceId: payments.referenceId,
  referenceType: payments.referenceType,
  refundedAmount: payments.refundedAmount,
  settledAt: payments.settledAt,
  status: payments.status,
};

/** Registered in the `subscription.payments` table. */
export function paymentRenewals(): SubscriptionPayments {
  return {
    client(env, db) {
      const client = createPayment(env as PaymentEnv);
      const methods = client
        .methods()
        .filter((method) => !NOT_FOR_RENEWAL.has(method.id))
        .map(({ id, label }) => ({ id, label }));
      return {
        create: ({ renewalId, returnUrl, ...input }) =>
          call(db, async () => {
            const { next, payment } = await client.create({
              ...input,
              ...returnUrlFor(env as PaymentEnv, returnUrl),
              referenceId: renewalId,
              referenceType: RENEWAL_REFERENCE_TYPE,
            });
            return { next, paymentId: payment.id };
          }),
        methods: () => methods,
        submit: (paymentId, input) =>
          call(db, async () => {
            await client.submit(paymentId, input);
          }),
      };
    },

    payment(db, paymentId) {
      return db
        .select(columns)
        .from(payments)
        .where(eq(payments.id, paymentId))
        .limit(1)
        .then((rows) => rows.at(0) as RenewalPayment | undefined);
    },

    // Joined on the reference, not on `payment_id`: a request that died between the two
    // writes left a payment its renewal does not name yet.
    unsettled(db) {
      return db
        .select({
          payment: columns,
          renewalId: subscriptionRenewals.id,
          subscriptionId: subscriptionRenewals.subscriptionId,
        })
        .from(payments)
        .innerJoin(
          subscriptionRenewals,
          eq(payments.referenceId, subscriptionRenewals.id)
        )
        .where(
          and(
            eq(payments.referenceType, RENEWAL_REFERENCE_TYPE),
            or(
              and(
                eq(payments.status, "successful"),
                inArray(subscriptionRenewals.status, ["open", "closed"])
              ),
              and(
                inArray(payments.status, ["failed", "cancelled"]),
                eq(subscriptionRenewals.status, "open")
              )
            )
          )
        )
        .then(
          (rows) =>
            rows as {
              payment: RenewalPayment;
              renewalId: string;
              subscriptionId: string;
            }[]
        );
    },
  };
}
