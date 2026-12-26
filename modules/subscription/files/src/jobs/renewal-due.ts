import {
  paymentPlanIds,
  renewalDueEvent,
  renewalPaidEvent,
  renewalPolicy,
  subjectOf,
} from "../renewal";
import type { RenewalPolicy } from "../renewal";
import { inSubscriptionStore, requireSubscriptionStore } from "../store";
import { applyEvent } from "../subscription";
import type { SubscriptionStore } from "../subscription";
import type { RegisteredJob } from "./event";
import type { RegisteredSchedule } from "./past-due-lockout";

// The daily sweep behind plans with `renewal: "payment"`. A card vendor notices that a period
// ended; a payment nobody has made yet notices nothing, so this job does.
//
// It runs two passes, in this order. First it settles payments whose listener failed: the
// `payments` row is the record, and a listener is only the fast path. Then it marks each row
// whose period ended, through `applyEvent`: `past_due`, or `canceled` when the subscriber
// asked to stop. `subscription.past-due-lockout` takes over an hour later.
//
// The order matters. A subscriber whose paid renewal was not applied yet must not be told
// that they owe it.

export const SUBSCRIPTION_RENEWAL_DUE_JOB = "subscription.renewal-due";

/** The schedule's own name, distinct from the job's. `defineSchedule` requires both. */
export const SUBSCRIPTION_RENEWAL_DUE_SCHEDULE =
  "subscription.renewal-due.daily";

/** 02:00 UTC daily, an hour ahead of the lockout sweep. */
export const SUBSCRIPTION_RENEWAL_DUE_CRON = "0 2 * * *";

export interface RenewalDueResult {
  /** Payments whose extension the listener had missed. */
  settled: number;
  /** Rows marked `past_due` or `canceled`. */
  due: number;
}

/**
 * One sweep. Safe to run twice, or beside itself: each write is an event with a fixed id, and
 * `applyEvent` checks the row again under its lock. One row that fails does not stop the
 * others; the failures are thrown together at the end, so the queue runs the job again.
 */
export async function runRenewalDue(
  db: SubscriptionStore,
  now: Date,
  policy: RenewalPolicy = renewalPolicy()
): Promise<RenewalDueResult> {
  const result: RenewalDueResult = { due: 0, settled: 0 };
  const errors: unknown[] = [];
  // A row whose payment could not be applied is left out of the second pass. It is paid, so
  // marking it due, or ending it, would be wrong.
  const failed = new Set<string>();
  const attempt = async (work: () => Promise<void>) => {
    try {
      await work();
      return true;
    } catch (error) {
      errors.push(error);
      return false;
    }
  };

  for (const { payment, renewalId } of await db.unsettledRenewals()) {
    let subscriptionId: string | undefined;
    const settled = await attempt(async () => {
      if (payment.status !== "successful") {
        await db.updateRenewal(renewalId, ["open"], {
          paymentId: payment.id,
          reason: "payment_failed",
          status: "closed",
        });
        return;
      }
      const renewal = await db.findRenewal(renewalId);
      subscriptionId = renewal?.subscriptionId;
      const row =
        renewal && (await db.findSubscription(renewal.subscriptionId));
      if (row) {
        const { applied } = await applyEvent(
          db,
          renewalPaidEvent(subjectOf(row), renewalId, payment.id),
          now,
          policy
        );
        result.settled += applied ? 1 : 0;
      }
    });
    if (!settled && subscriptionId !== undefined) {
      failed.add(subscriptionId);
    }
  }

  const plans = paymentPlanIds(policy);
  const rows =
    plans.length > 0 && policy.providers.length > 0
      ? await db.renewalsDue(now, plans, policy.providers)
      : [];
  for (const row of rows.filter((entry) => !failed.has(entry.id))) {
    await attempt(async () => {
      const { applied } = await applyEvent(
        db,
        renewalDueEvent(row),
        now,
        policy
      );
      result.due += applied ? 1 : 0;
    });
  }

  if (errors.length > 0) {
    throw new AggregateError(
      errors,
      `subscription.renewal-due: ${errors.length} row(s) failed. The others are done, and a second run is safe.`
    );
  }
  return result;
}

/** The job, as the `jobs` table registers it. */
export const renewalDueJob = (): RegisteredJob => ({
  durable: false,
  name: SUBSCRIPTION_RENEWAL_DUE_JOB,
  parse: (payload: unknown) => Promise.resolve(payload),
  run: async () => {
    await inSubscriptionStore(async () => {
      await runRenewalDue(requireSubscriptionStore(), new Date());
    });
  },
});

/** The daily tick, as the `schedules` table registers it. */
export const renewalDueSchedule = (): RegisteredSchedule => ({
  cron: SUBSCRIPTION_RENEWAL_DUE_CRON,
  job: SUBSCRIPTION_RENEWAL_DUE_JOB,
  name: SUBSCRIPTION_RENEWAL_DUE_SCHEDULE,
  payload: {},
});
