import { defineColumnClasses } from "../column-class";
import { subscriptionRenewals as subscriptionRenewalsTable } from "../schema/subscription";

// How the production read-only role reads `subscription_renewals`. See `../column-class.ts`.
// `next` can hold a hosted checkout url or an embedded form's token.

export const subscriptionRenewals = defineColumnClasses(
  subscriptionRenewalsTable,
  {
    amount: "plain",
    createdAt: "plain",
    currency: "plain",
    dueAt: "plain",
    id: "plain",
    interval: "plain",
    method: "plain",
    next: "secret",
    paymentId: "plain",
    plan: "plain",
    reason: "plain",
    status: "plain",
    submittedAt: "plain",
    subscriptionId: "plain",
    updatedAt: "plain",
  }
);
