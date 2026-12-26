// Repo-only: the renewal half of the `SubscriptionStore` port for a test that renews nothing.

import type { SubscriptionStore } from "./subscription.ts";

export const noRenewals: Pick<
  SubscriptionStore,
  | "findRenewal"
  | "findSubscription"
  | "insertRenewal"
  | "latestRenewal"
  | "lockSubscription"
  | "renewalPayment"
  | "renewalsDue"
  | "unsettledRenewals"
  | "updateRenewal"
> = {
  findRenewal: () => Promise.resolve(undefined),
  findSubscription: () => Promise.resolve(undefined),
  insertRenewal: () => Promise.resolve(undefined),
  latestRenewal: () => Promise.resolve(undefined),
  lockSubscription: () => Promise.resolve(undefined),
  renewalPayment: () => Promise.resolve(undefined),
  renewalsDue: () => Promise.resolve([]),
  unsettledRenewals: () => Promise.resolve([]),
  updateRenewal: () => Promise.resolve(false),
};
