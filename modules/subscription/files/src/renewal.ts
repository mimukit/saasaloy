import { findPlan, paymentRenewedProviders } from "./define";
import { plans as projectPlans } from "./plans";
import { SubscriptionError, isLiveStatus } from "./provider";
import type {
  BillableSubject,
  Plan,
  PlanInterval,
  PlanPrice,
  Subscription,
  SubscriptionEvent,
  SubscriptionInput,
  SubscriptionWrite,
} from "./provider";
import type { SubscriptionStore } from "./subscription";

// Renewing a plan with `renewal: "payment"`: the subscriber pays each period through the
// `payment` capability, because the vendor has no subscription object to bill (ADR 0045,
// ADR 0084).
//
// Each attempt is one `subscription_renewals` row. It fixes the quote (plan, interval, price,
// due date) before the payment exists, and `payments.reference_id` names it. The database
// allows one `open` row per subscription, which is what stops two open payments for one
// period.
//
// Nothing here writes `subscriptions`. A paid renewal becomes a `payment.succeeded` event
// whose id is the payment id, and `applyEvent` computes the new period from the row it holds
// locked. So a payment extends once however often it is reported, and no stale copy of the
// row can undo a change made in between.
//
// The core still imports no `@repo/payment`. `RenewalPayments` is the slice it needs, and
// `apps/api` supplies it when `payment` is installed.

/** The `reference_type` a renewal's payment carries. */
export const RENEWAL_REFERENCE_TYPE = "subscription";

/** The `subscription_events.provider` of the events this file mints. */
export const RENEWAL_EVENT_PROVIDER = "payment";

/**
 * - `open`: the subscriber may still pay it. One per subscription.
 * - `closed`: its payment failed, or a newer attempt replaced it. Money that arrives for it
 *   anyway still buys its period.
 * - `applied`: paid, and the period was extended. Final.
 * - `refused`: paid, and nothing was extended. `reason` says why; staff refund it. Final.
 */
export type RenewalStatus = "open" | "closed" | "applied" | "refused";

export type RenewalReason =
  | "payment_failed"
  | "replaced"
  | "not_started"
  | "plan_changed"
  | "canceled"
  | "refunded";

/** What the subscriber does next: the `payment` capability's answer, kept as it came. */
export type RenewalNext =
  | {
      kind: "instructions";
      instructions: {
        account?: { label: string; number: string; name?: string };
        fields: { id: string; label: string; placeholder?: string }[];
        note?: string;
      };
    }
  | { kind: "redirect"; url: string }
  | { kind: "client"; token: string }
  | { kind: "settled" };

/** One `subscription_renewals` row. */
export interface Renewal {
  id: string;
  subscriptionId: string;
  status: RenewalStatus;
  reason: RenewalReason | null;
  /** The quote, as it stood when the subscriber asked. */
  plan: string;
  interval: PlanInterval;
  amount: number;
  currency: string;
  /** The end of the period this renewal follows. */
  dueAt: Date;
  method: string;
  /** Null until `payment` has created the row. */
  paymentId: string | null;
  next: RenewalNext | null;
  /**
   * When the payer sent a transaction id. Written under the subscription's row lock before
   * `payment` hears of it, so a plan change and a submission cannot pass each other.
   */
  submittedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type NewRenewal = Pick<
  Renewal,
  | "subscriptionId"
  | "plan"
  | "interval"
  | "amount"
  | "currency"
  | "dueAt"
  | "method"
>;

export type RenewalPatch = Partial<
  Pick<Renewal, "status" | "reason" | "paymentId" | "next" | "submittedAt">
>;

/** The part of a `payments` row a renewal reads. The payments table decides; no event does. */
export interface RenewalPayment {
  id: string;
  status: "pending" | "submitted" | "successful" | "failed" | "cancelled";
  amount: number;
  refundedAmount: number;
  referenceType: string;
  referenceId: string;
  settledAt: Date | null;
}

export interface RenewalMethod {
  id: string;
  label: string;
}

export interface RenewalSubmission {
  transactionId?: string;
  senderAccount?: string;
  amount?: number;
}

/** The slice of the `payment` capability a renewal calls. */
export interface RenewalPayments {
  methods(): RenewalMethod[];
  create(input: {
    renewalId: string;
    method: string;
    amount: number;
    currency: string;
    userId: string;
    returnUrl?: string;
  }): Promise<{ paymentId: string; next: RenewalNext }>;
  submit(paymentId: string, input: RenewalSubmission): Promise<void>;
}

/** Which plans and providers renew by payment. A test passes its own. */
export interface RenewalPolicy {
  plans: Plan[];
  /** Provider names that set `renewsByPayment`. */
  providers: readonly string[];
}

export function renewalPolicy(): RenewalPolicy {
  return { plans: projectPlans, providers: paymentRenewedProviders() };
}

/** The ids of the plans that renew by payment. */
export function paymentPlanIds(policy: RenewalPolicy): string[] {
  return policy.plans
    .filter((plan) => plan.renewal === "payment")
    .map((plan) => plan.id);
}

/**
 * Whether a row renews by payment: its plan says so **and** its provider never bills on its
 * own. Both, because a plan switched to `renewal: "payment"` still has old rows that the
 * vendor keeps charging.
 */
export function renewsByPayment(
  row: { plan: string; provider?: string | null },
  policy: RenewalPolicy
): boolean {
  return (
    row.provider !== null &&
    row.provider !== undefined &&
    policy.providers.includes(row.provider) &&
    paymentPlanIds(policy).includes(row.plan)
  );
}

/** When the subscriber owes the next period: the trial's end while trialing, else the period's. */
export function dueAtOf(
  row: Pick<Subscription, "periodEnd" | "status" | "trialEnd">
): Date | null {
  return (
    (row.status === "trialing" ? row.trialEnd : null) ?? row.periodEnd ?? null
  );
}

/**
 * One interval later, in UTC. A month is a calendar month, and a day the target month does
 * not have becomes its last day: 31 January plus one month is 28 February.
 */
export function addInterval(from: Date, interval: PlanInterval): Date {
  const to = new Date(from);
  const day = to.getUTCDate();
  to.setUTCDate(1);
  to.setUTCMonth(to.getUTCMonth() + (interval === "yearly" ? 12 : 1));
  const last = new Date(
    Date.UTC(to.getUTCFullYear(), to.getUTCMonth() + 1, 0)
  ).getUTCDate();
  to.setUTCDate(Math.min(day, last));
  return to;
}

/** A row's columns as an event may write them: without the ones only the core owns. */
export function projectionOf(row: Subscription): SubscriptionInput {
  const {
    createdAt: _createdAt,
    customerType: _customerType,
    id: _id,
    lockedAt: _lockedAt,
    provider: _provider,
    referenceId: _referenceId,
    reminderSentAt: _reminderSentAt,
    updatedAt: _updatedAt,
    ...projected
  } = row;
  return projected;
}

/**
 * The row after one paid renewal. It continues from the old period end, so days used in the
 * grace period count as used. Days spent locked out are added back: the subscriber had no
 * plan on them, and a slow staff review must not eat the time they paid for.
 */
export function extended(
  row: Subscription,
  interval: PlanInterval,
  settledAt: Date
): SubscriptionInput {
  const locked = row.lockedAt
    ? Math.max(0, settledAt.getTime() - row.lockedAt.getTime())
    : 0;
  const start = new Date((dueAtOf(row) ?? settledAt).getTime() + locked);
  const end = addInterval(start, interval);
  return {
    ...projectionOf(row),
    // A subscriber who paid and then cancelled keeps the period they paid for.
    cancelAt: row.cancelAtPeriodEnd ? end : (row.cancelAt ?? null),
    periodEnd: end,
    periodStart: start,
    status: "active",
  };
}

/**
 * What `to` costs against `from`: 2 is twice as dear, 0.5 half. Both are priced by the month
 * at the interval the row is on, or at the only interval a plan sells.
 */
function priceRatio(
  from: string,
  to: string,
  interval: PlanInterval,
  policy: RenewalPolicy
): number {
  const byMonth = (id: string): number => {
    const price = policy.plans.find((plan) => plan.id === id)?.price ?? {};
    const yearly = price.yearly && price.yearly.amount / 12;
    const monthly = price.monthly?.amount;
    return (
      (interval === "yearly" ? (yearly ?? monthly) : (monthly ?? yearly)) ?? 0
    );
  };
  const [old, next] = [byMonth(from), byMonth(to)];
  return old > 0 && next > 0 ? next / old : 1;
}

/**
 * Whether a live payment-renewed row may move to this plan. Not to a plan that renews
 * another way, whose provider would start a period nobody paid for, and not to another
 * currency, in which the paid time has no value to carry over.
 */
export function canMoveTo(
  row: Subscription,
  planId: string,
  policy: RenewalPolicy = renewalPolicy()
): boolean {
  if (row.plan === planId || !renewsByPayment(row, policy)) {
    return true;
  }
  const currencies = (id: string) =>
    new Set(
      Object.values(
        policy.plans.find((plan) => plan.id === id)?.price ?? {}
      ).map((price) => price.currency)
    );
  const target = currencies(planId);
  return (
    paymentPlanIds(policy).includes(planId) &&
    [...currencies(row.plan)].every((currency) => target.has(currency))
  );
}

/**
 * A provider's projection onto a payment-renewed row that is still live. The provider names
 * the plan and whether it cancels; the paid period, the status and the lockout clock stay as
 * they are, because no provider was paid for them. Without this, `subscription-console` would
 * start a new free period on every plan change.
 *
 * A dearer plan shortens the paid time that is left, so it is worth the same money: 30 days
 * at 499 become 15 days at 998. A cheaper plan does not lengthen it, because the time may
 * have been free.
 */
export function keepPaidPeriod(
  input: SubscriptionInput,
  row: Subscription,
  now: Date,
  policy: RenewalPolicy
): SubscriptionWrite {
  const left = (row.periodEnd?.getTime() ?? 0) - now.getTime();
  const ratio = priceRatio(row.plan, input.plan, intervalOf(row), policy);
  const periodEnd =
    row.status === "active" && left > 0 && ratio > 1
      ? new Date(now.getTime() + Math.floor(left / ratio))
      : (row.periodEnd ?? null);
  return {
    ...input,
    cancelAt: input.cancelAtPeriodEnd ? dueAtOf({ ...row, periodEnd }) : null,
    periodEnd,
    periodStart: row.periodStart ?? null,
    status: row.status,
    trialEnd: row.trialEnd ?? null,
    trialStart: row.trialStart ?? null,
    updatedAt: row.updatedAt,
  };
}

/** The event a paid renewal becomes. The payment id is the dedupe key. */
export function renewalPaidEvent(
  subject: BillableSubject,
  renewalId: string,
  paymentId: string
): SubscriptionEvent {
  return {
    occurredAt: new Date(),
    provider: RENEWAL_EVENT_PROVIDER,
    providerEventId: paymentId,
    renewal: { id: renewalId },
    subject,
    type: "payment.succeeded",
  };
}

/** The event the job raises for a row whose period ended. */
export function renewalDueEvent(row: Subscription): SubscriptionEvent {
  const dueAt = dueAtOf(row) ?? row.updatedAt;
  const what = row.cancelAtPeriodEnd ? "end" : "due";
  return {
    due: { dueAt, subscriptionId: row.id },
    occurredAt: new Date(),
    provider: RENEWAL_EVENT_PROVIDER,
    providerEventId: `${what}:${row.id}:${dueAt.toISOString()}`,
    subject: subjectOf(row),
    type: "renewal.due",
  };
}

export function subjectOf(row: Subscription): BillableSubject {
  return { customerType: row.customerType, referenceId: row.referenceId };
}

/**
 * Apply a paid renewal inside `applyEvent`'s transaction. The subscription row lock is the
 * mutex for everything about its renewals, so it is taken before the renewal is read.
 */
export async function applyRenewalPaid(
  tx: SubscriptionStore,
  renewalId: string,
  paymentId: string
): Promise<Subscription | undefined> {
  const found = await tx.findRenewal(renewalId);
  const row =
    found && (await tx.lockSubscription({ id: found.subscriptionId }));
  const renewal = row && (await tx.findRenewal(renewalId));
  if (!renewal) {
    throw new SubscriptionError(
      "not_found",
      `No renewal with id "${renewalId}" for payment "${paymentId}".`
    );
  }
  if (renewal.status === "applied" || renewal.status === "refused") {
    return row;
  }

  // The payments table decides, not the event. A listener that ran for a change which was
  // rolled back, or a forged message, stops here and leaves no trace.
  const payment = await tx.renewalPayment(paymentId);
  if (
    payment?.status !== "successful" ||
    payment.referenceType !== RENEWAL_REFERENCE_TYPE ||
    payment.referenceId !== renewal.id
  ) {
    throw new SubscriptionError(
      "provider_error",
      `Payment "${paymentId}" is not a successful payment for renewal "${renewalId}".`,
      { retryable: true }
    );
  }

  let reason: RenewalReason | undefined;
  if (payment.refundedAmount >= payment.amount) {
    reason = "refunded";
  } else if (!isLiveStatus(row.status)) {
    reason = "canceled";
  } else if (row.plan !== renewal.plan) {
    reason = "plan_changed";
  }

  if (reason) {
    await tx.updateRenewal(renewal.id, ["open", "closed"], {
      paymentId,
      reason,
      status: "refused",
    });
    // oxlint-disable-next-line no-console -- the core has no logger, and staff owe a refund
    console.error(
      `subscription ${row.id}: payment ${paymentId} was received but extends nothing (${reason}). Refund it on the Payments page.`
    );
    return row;
  }

  const next = await tx.upsertSubscription(
    subjectOf(row),
    extended(row, renewal.interval, payment.settledAt ?? new Date())
  );
  await tx.updateRenewal(renewal.id, ["open", "closed"], {
    paymentId,
    reason: null,
    status: "applied",
  });
  // The payer switched methods and the first payment came in after all. The attempt they
  // left open asks for a period they now have. One already under review stays: it is money.
  const other = await tx.latestRenewal(row.id);
  if (other?.status === "open" && !(await inReview(tx, other, new Date()))) {
    await tx.updateRenewal(other.id, ["open"], {
      reason: "replaced",
      status: "closed",
    });
  }
  if (row.lockedAt) {
    await tx.patchSubscription(row.id, { lockedAt: null });
  }
  return { ...next, lockedAt: null };
}

/**
 * Mark a row whose period ended: `past_due` when the subscriber owes the next one, `canceled`
 * when they asked to stop. Answers `undefined`, and writes nothing, when the row moved since
 * the job read it.
 */
export function dueWrite(
  row: Subscription | undefined,
  event: SubscriptionEvent,
  now: Date,
  policy: RenewalPolicy
): SubscriptionInput | undefined {
  if (!row || !isLiveStatus(row.status) || !renewsByPayment(row, policy)) {
    return;
  }
  const dueAt = dueAtOf(row);
  if (
    !dueAt ||
    dueAt > now ||
    renewalDueEvent(row).providerEventId !== event.providerEventId
  ) {
    return;
  }
  if (row.cancelAtPeriodEnd) {
    return {
      ...projectionOf(row),
      canceledAt: row.canceledAt ?? now,
      endedAt: dueAt,
      status: "canceled",
    };
  }
  if (row.status === "past_due") {
    return;
  }
  // `periodEnd` takes the due date, so a trial's end stays the due date once the status no
  // longer says `trialing`.
  return { ...projectionOf(row), periodEnd: dueAt, status: "past_due" };
}

const DAY = 24 * 60 * 60 * 1000;

/** How long a hosted checkout's url is handed out again before a new payment replaces it. */
const REUSE_MS = 30 * 60 * 1000;

/** How long an attempt with no payment yet blocks a second one: its request is still running. */
const STARTING_MS = 2 * 60 * 1000;

function intervalOf(row: Subscription): PlanInterval {
  return row.billingInterval?.startsWith("year") ? "yearly" : "monthly";
}

/** What the next period costs on this row, or nothing when the row does not renew by payment. */
function quoteOf(
  row: Subscription | undefined,
  policy: RenewalPolicy
):
  | { dueAt: Date; interval: PlanInterval; plan: string; price: PlanPrice }
  | undefined {
  if (!row || !isLiveStatus(row.status) || !renewsByPayment(row, policy)) {
    return;
  }
  const interval = intervalOf(row);
  const price = findPlan(policy.plans, row.plan).price[interval];
  const dueAt = dueAtOf(row);
  return price && dueAt
    ? { dueAt, interval, plan: row.plan, price }
    : undefined;
}

function opensAtOf(dueAt: Date, windowDays: number): Date {
  return new Date(dueAt.getTime() - windowDays * DAY);
}

/** Whether an open attempt's next step is still good to hand out again. */
function reusable(renewal: Renewal, now: Date): boolean {
  return (
    renewal.next !== null &&
    (renewal.next.kind === "instructions" ||
      now.getTime() - renewal.createdAt.getTime() < REUSE_MS)
  );
}

export interface StartRenewalInput {
  subject: BillableSubject;
  userId: string;
  method: string;
  returnUrl?: string;
  windowDays: number;
}

/**
 * Open a payment for the subject's next period, or hand back the one already open. The
 * subject comes from the session, never from the request body, and the amount from
 * `plans.ts`.
 */
export async function startRenewal(
  store: SubscriptionStore,
  payments: RenewalPayments,
  input: StartRenewalInput,
  now: Date = new Date(),
  policy: RenewalPolicy = renewalPolicy()
): Promise<{ renewalId: string; next: RenewalNext }> {
  const latest = await store.latestSubscription(input.subject);
  if (!latest) {
    throw new SubscriptionError(
      "not_found",
      "There is no subscription to renew."
    );
  }
  if (!payments.methods().some((method) => method.id === input.method)) {
    throw new SubscriptionError(
      "invalid_request",
      `"${input.method}" is not a payment method this project takes.`
    );
  }

  const opened = await store.transaction(async (tx) => {
    const row = await tx.lockSubscription({ id: latest.id });
    const quote = quoteOf(row, policy);
    if (!row || !quote) {
      throw new SubscriptionError(
        "invalid_request",
        "This subscription does not renew by payment."
      );
    }
    if (row.cancelAtPeriodEnd) {
      throw new SubscriptionError(
        "invalid_request",
        "This subscription is set to cancel. Restore it before you renew."
      );
    }
    const opensAt = opensAtOf(quote.dueAt, input.windowDays);
    if (opensAt > now) {
      throw new SubscriptionError(
        "invalid_request",
        `This subscription is paid until ${quote.dueAt.toISOString()}. Renewal opens on ${opensAt.toISOString()}.`
      );
    }

    const prior = await tx.latestRenewal(row.id);
    if (prior?.status === "open") {
      const reason = await replaceable(tx, prior, quote, input.method, now);
      if (reason === undefined) {
        return prior;
      }
      await tx.updateRenewal(prior.id, ["open"], { reason, status: "closed" });
    }

    const renewal = await tx.insertRenewal({
      amount: quote.price.amount,
      currency: quote.price.currency,
      dueAt: quote.dueAt,
      interval: quote.interval,
      method: input.method,
      plan: quote.plan,
      subscriptionId: row.id,
    });
    if (!renewal) {
      throw starting();
    }
    return renewal;
  });

  if (opened.next) {
    return { next: opened.next, renewalId: opened.id };
  }

  // Outside the transaction: a gateway call must not hold the row lock. A provider may settle
  // the payment in here, so nothing below may move the status of an applied renewal.
  let created: Awaited<ReturnType<RenewalPayments["create"]>>;
  try {
    created = await payments.create({
      amount: opened.amount,
      currency: opened.currency,
      method: opened.method,
      renewalId: opened.id,
      userId: input.userId,
      ...(input.returnUrl === undefined ? {} : { returnUrl: input.returnUrl }),
    });
  } catch (error) {
    await store.updateRenewal(opened.id, ["open"], {
      reason: "payment_failed",
      status: "closed",
    });
    throw error;
  }
  await store.updateRenewal(
    opened.id,
    ["open", "closed", "applied", "refused"],
    { next: created.next, paymentId: created.paymentId }
  );
  return { next: created.next, renewalId: opened.id };
}

function starting(): SubscriptionError {
  return new SubscriptionError(
    "conflict",
    "A renewal is already being started. Wait a moment and reload.",
    { retryable: true }
  );
}

/** Why the open attempt may give way to a new one, or `undefined` to hand it out again. */
async function replaceable(
  tx: SubscriptionStore,
  prior: Renewal,
  quote: NonNullable<ReturnType<typeof quoteOf>>,
  method: string,
  now: Date
): Promise<RenewalReason | undefined> {
  const payment =
    prior.paymentId === null
      ? undefined
      : await tx.renewalPayment(prior.paymentId);
  if (!payment || (payment.status === "pending" && !prior.next)) {
    if (now.getTime() - prior.createdAt.getTime() < STARTING_MS) {
      throw starting();
    }
    return "not_started";
  }
  if (payment.status !== "successful" && (await inReview(tx, prior, now))) {
    throw new SubscriptionError(
      "conflict",
      "Your last payment is under review. Wait for the result before you pay again."
    );
  }
  if (payment.status === "successful") {
    throw new SubscriptionError(
      "conflict",
      "Your last payment was received and is being applied. Do not pay again."
    );
  }
  if (payment.status !== "pending") {
    return "payment_failed";
  }
  const same =
    prior.method === method &&
    prior.plan === quote.plan &&
    prior.interval === quote.interval &&
    prior.amount === quote.price.amount &&
    prior.currency === quote.price.currency &&
    prior.dueAt.getTime() === quote.dueAt.getTime();
  return same && reusable(prior, now) ? undefined : "replaced";
}

/**
 * Send the transaction id of a manual renewal payment to staff. The renewal has to be the
 * subject's own; any other id answers the same `not_found` as one that does not exist.
 */
export async function submitRenewal(
  store: SubscriptionStore,
  payments: RenewalPayments,
  input: {
    subject: BillableSubject;
    renewalId: string;
    submission: RenewalSubmission;
  },
  now: Date = new Date()
): Promise<void> {
  const latest = await store.latestSubscription(input.subject);
  const paymentId = await store.transaction(async (tx) => {
    const row = latest && (await tx.lockSubscription({ id: latest.id }));
    const renewal = await tx.findRenewal(input.renewalId);
    if (!row || renewal?.subscriptionId !== row.id) {
      throw new SubscriptionError(
        "not_found",
        `No renewal with id "${input.renewalId}".`
      );
    }
    if (
      renewal.status !== "open" ||
      renewal.paymentId === null ||
      renewal.plan !== row.plan ||
      !isLiveStatus(row.status)
    ) {
      throw new SubscriptionError(
        "conflict",
        "This renewal is no longer open. Reload the page and start again."
      );
    }
    if (await inReview(tx, renewal, now)) {
      throw new SubscriptionError(
        "conflict",
        "This payment was sent already and is under review."
      );
    }
    await tx.updateRenewal(renewal.id, ["open"], { submittedAt: now });
    return renewal.paymentId;
  });
  try {
    await payments.submit(paymentId, input.submission);
  } catch (error) {
    // A mistyped transaction id: the payer corrects it, and nothing is under review.
    await store.updateRenewal(input.renewalId, ["open"], { submittedAt: null });
    throw error;
  }
}

/**
 * Whether staff hold, or are about to hold, a payment for this attempt. `submittedAt` covers
 * the moment before the payment row says so; a request that died there stops counting.
 */
async function inReview(
  store: SubscriptionStore,
  renewal: Renewal,
  now: Date
): Promise<boolean> {
  if (renewal.status !== "open" || renewal.paymentId === null) {
    return false;
  }
  const payment = await store.renewalPayment(renewal.paymentId);
  return (
    payment?.status === "submitted" ||
    payment?.status === "successful" ||
    (payment?.status === "pending" &&
      renewal.submittedAt !== null &&
      now.getTime() - renewal.submittedAt.getTime() < STARTING_MS)
  );
}

/** Whether the subscription's newest renewal payment waits for a verdict. */
export async function paymentInReview(
  store: SubscriptionStore,
  subscriptionId: string,
  now: Date = new Date()
): Promise<boolean> {
  const renewal = await store.latestRenewal(subscriptionId);
  return renewal !== undefined && (await inReview(store, renewal, now));
}

/**
 * Refuse a checkout or a plan change that a live payment-renewed row cannot take. It reads
 * the latest row, locked out or not: a locked subscriber picks a plan through checkout.
 * `applyEvent` holds the same rules under the row lock; this one gives the caller a reason.
 */
export async function assertPlanChange(
  store: SubscriptionStore,
  subject: BillableSubject,
  planId: string,
  windowDays: number,
  now: Date = new Date(),
  policy: RenewalPolicy = renewalPolicy()
): Promise<void> {
  const row = await store.latestSubscription(subject);
  if (
    !row ||
    row.plan === planId ||
    !isLiveStatus(row.status) ||
    !renewsByPayment(row, policy)
  ) {
    return;
  }
  if (await paymentInReview(store, row.id, now)) {
    throw new SubscriptionError(
      "conflict",
      "A renewal payment for the current plan is under review. Change the plan after the result."
    );
  }
  if (!canMoveTo(row, planId, policy)) {
    throw new SubscriptionError(
      "invalid_request",
      `A subscription on "${row.plan}" is paid by the period and cannot move to "${planId}". Cancel it, and subscribe again once it has ended.`
    );
  }
  // A dearer plan shortens the time left, so going down and up again would destroy time that
  // was paid for. Going down waits until there is little left to lose.
  const opensAt = opensAtOf(dueAtOf(row) ?? now, windowDays);
  if (
    row.status === "active" &&
    opensAt > now &&
    priceRatio(row.plan, planId, intervalOf(row), policy) < 1
  ) {
    throw new SubscriptionError(
      "invalid_request",
      `The current plan is paid for. You can move to a cheaper one from ${opensAt.toISOString().slice(0, 10)}.`
    );
  }
}

/** The renewal half of the subscription screen. */
export interface RenewalView {
  amount: number;
  currency: string;
  interval: PlanInterval;
  planName: string;
  dueAt: Date;
  opensAt: Date;
  /** The period is over and the next one is not paid. */
  overdue: boolean;
  /** Set to cancel at the period end, so it does not renew. */
  cancels: boolean;
  /** Whether `startRenewal` would open or resume a payment now. */
  canRenew: boolean;
  /** Whether the lockout already took the plan away. */
  locked: boolean;
  /** The last payment for this period was rejected or failed. */
  lastFailed: boolean;
  open: {
    id: string;
    amount: number;
    currency: string;
    method: string;
    status: "pending" | "review";
    /** Present while the subscriber still has to act. */
    next: RenewalNext | null;
  } | null;
}

/** What the subject owes next, or `null` when their subscription does not renew by payment. */
export async function readRenewal(
  store: SubscriptionStore,
  subject: BillableSubject,
  windowDays: number,
  now: Date = new Date(),
  policy: RenewalPolicy = renewalPolicy()
): Promise<RenewalView | null> {
  const row = await store.latestSubscription(subject);
  const quote = quoteOf(row, policy);
  if (!row || !quote) {
    return null;
  }
  const renewal = await store.latestRenewal(row.id);
  const payment = renewal?.paymentId
    ? await store.renewalPayment(renewal.paymentId)
    : undefined;

  let open: RenewalView["open"] = null;
  if (renewal?.status === "open" && payment) {
    const review =
      payment.status === "submitted" || payment.status === "successful";
    if (review || (payment.status === "pending" && reusable(renewal, now))) {
      open = {
        amount: renewal.amount,
        currency: renewal.currency,
        id: renewal.id,
        method: renewal.method,
        next: review ? null : renewal.next,
        status: review ? "review" : "pending",
      };
    }
  }

  const opensAt = opensAtOf(quote.dueAt, windowDays);
  return {
    amount: quote.price.amount,
    canRenew:
      opensAt <= now &&
      row.cancelAtPeriodEnd !== true &&
      open?.status !== "review",
    cancels: row.cancelAtPeriodEnd === true,
    currency: quote.price.currency,
    dueAt: quote.dueAt,
    interval: quote.interval,
    lastFailed:
      open === null &&
      (payment?.status === "failed" || payment?.status === "cancelled") &&
      renewal?.dueAt.getTime() === quote.dueAt.getTime(),
    locked: Boolean(row.lockedAt),
    open,
    opensAt,
    overdue: quote.dueAt <= now,
    planName: findPlan(policy.plans, row.plan).name,
  };
}
