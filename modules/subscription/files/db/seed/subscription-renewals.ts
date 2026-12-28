import { subscriptionRenewals as subscriptionRenewalsTable } from "../../schema/subscription";
import { defineSlice } from "../slice";

// Empty on purpose. The seeded plans renew through their vendor, so no seeded subscription
// has a renewal of its own.

export const subscriptionRenewals = defineSlice(subscriptionRenewalsTable, {
  rows: {},
});
