import { notifySubscription } from "./notify";
import type {
  SubscriptionNotificationKind,
  SubscriptionRecipient,
} from "./notify";
import { isLiveStatus } from "./provider";
import type {
  BillableSubject,
  SubscriptionEvent,
  Subscription,
  SubscriptionInput,
  SubscriptionWrite,
} from "./provider";
import {
  applyRenewalPaid,
  canMoveTo,
  dueAtOf,
  dueWrite,
  keepPaidPeriod,
  paymentInReview,
  projectionOf,
  renewalPolicy,
  renewsByPayment,
} from "./renewal";
import type {
  NewRenewal,
  Renewal,
  RenewalPatch,
  RenewalPayment,
  RenewalPolicy,
  RenewalStatus,
} from "./renewal";

// Reading the projection, and writing it from a normalized event. Everything that touches
// `subscriptions` and `subscription_events` goes through here, so the dedupe rule lives in
// one place and a provider never writes a row itself (ADR 0034).
//
// The database arrives as a **port**, not as a Drizzle client. `packages/subscription` has zero
// npm runtime dependencies, so it cannot import `drizzle-orm` to type a query, and a
// structural type over a query builder would pin the core to one ORM's shape. A port of
// a few named methods keeps the core vendor-blind, keeps these rules unit-testable with a
// fake, and leaves the SQL in the one workspace that owns the schema. `apps/api` builds
// the port over its request-scoped client (ADR 0029) and hands it in.

/** What `applyEvent` writes into `subscription_events`. */
export interface SubscriptionEventRecord {
  provider: string;
  providerEventId: string;
  type: string;
  receivedAt: Date;
}

/** Columns only the core writes. A provider never sets one of these. */
export interface SubscriptionPatch {
  lockedAt?: Date | null;
  reminderSentAt?: Date | null;
}

/**
 * The persistence port. One implementation per project, built over the installed database
 * driver; the tests in this folder use an in-memory fake.
 */
export interface SubscriptionStore {
  /**
   * Run `body` in one database transaction, with a store whose every method writes inside
   * it, and commit when it resolves. A throw rolls back every write `body` made through
   * that store. `applyEvent` puts the dedupe row and the projection in one transaction, so
   * a failed write leaves no `subscription_events` row and the redelivery applies. Never
   * send an email or call a vendor inside `body`.
   */
  transaction<T>(body: (store: SubscriptionStore) => Promise<T>): Promise<T>;
  /**
   * Insert the event row. Returns `false` when `(provider, providerEventId)` is already
   * there, which is the whole dedupe: it is the table's primary key, so the answer comes
   * from the database rather than from a read the next delivery could race.
   */
  recordEvent(record: SubscriptionEventRecord): Promise<boolean>;
  /** Stamp `processedAt` once the side effects for this event are done. */
  markEventProcessed(
    provider: string,
    providerEventId: string,
    at: Date
  ): Promise<void>;
  /** The most recent row for this subject, whatever its status. */
  latestSubscription(
    subject: BillableSubject
  ): Promise<Subscription | undefined>;
  /**
   * Insert or update the row `providerSubscriptionId` names, under this subject. The
   * column is unique, so a redelivered vendor state converges rather than duplicating.
   */
  upsertSubscription(
    subject: BillableSubject,
    input: SubscriptionWrite
  ): Promise<Subscription>;
  /** One row by its own id. */
  findSubscription(id: string): Promise<Subscription | undefined>;
  /**
   * The row, held with a row lock until the transaction ends. Call it inside `transaction`.
   * Whatever is computed from it is still true when it is written.
   */
  lockSubscription(
    by: { id: string } | { providerSubscriptionId: string }
  ): Promise<Subscription | undefined>;
  /** Write the core-only columns on one row. */
  patchSubscription(id: string, patch: SubscriptionPatch): Promise<void>;
  /**
   * Every row still `past_due` whose `past_due` window opened before `before` and which
   * the lockout job has not locked yet. The daily job's whole query.
   *
   * "Opened before" is read off `updatedAt`, because the projection has one writer and it
   * stamps that column on every vendor state change — so it is the moment the vendor last
   * said `past_due`. A separate `pastDueSince` column would be a second thing to keep in
   * step for no extra truth.
   */
  pastDueSince(before: Date): Promise<Subscription[]>;
  /**
   * The payment-renewed rows whose period ended at or before `at`: `active` and `trialing`
   * ones, and `past_due` ones that are set to cancel.
   */
  renewalsDue(
    at: Date,
    plans: readonly string[],
    providers: readonly string[]
  ): Promise<Subscription[]>;
  /**
   * Insert an `open` renewal, or answer `undefined` when the subscription already has one.
   * The database decides, through a partial unique index.
   */
  insertRenewal(input: NewRenewal): Promise<Renewal | undefined>;
  findRenewal(id: string): Promise<Renewal | undefined>;
  /** The newest attempt. When any attempt is open, it is this one. */
  latestRenewal(subscriptionId: string): Promise<Renewal | undefined>;
  /** Write only while the status is one of `from`. Answers whether it wrote. */
  updateRenewal(
    id: string,
    from: readonly RenewalStatus[],
    patch: RenewalPatch
  ): Promise<boolean>;
  /** The `payments` row, or nothing when there is none or `payment` is not installed. */
  renewalPayment(paymentId: string): Promise<RenewalPayment | undefined>;
  /**
   * Renewals whose payment has a verdict they do not show: paid and not yet applied, or
   * failed and still open.
   */
  unsettledRenewals(): Promise<
    { payment: RenewalPayment; renewalId: string; subscriptionId: string }[]
  >;
  /**
   * Where a subscription email for this subject goes, or nothing when the project can no longer
   * resolve one — a deleted user, an organization with no subscription contact.
   *
   * On the port rather than in the notifier because the answer is a database read, and
   * `apps/api` is the workspace that owns the schema. `subject.ts` decides *what* a subject
   * is; this decides where to write to it, and `teams` replaces both together.
   */
  recipientFor(
    subject: BillableSubject
  ): Promise<SubscriptionRecipient | undefined>;
}

/**
 * The subject's live subscription, or `undefined`. "Live" means the status still entitles
 * the paid plan (`trialing`, `active`, `past_due`) **and** the lockout job has not set
 * `lockedAt`. A locked row is deliberately not live: that is how a `past_due` subject drops
 * to the default plan after `config.subscription.lockoutDays` without the vendor changing anything.
 */
export async function currentSubscription(
  db: SubscriptionStore,
  subject: BillableSubject
): Promise<Subscription | undefined> {
  const latest = await db.latestSubscription(subject);
  if (!latest) {
    return undefined;
  }
  if (!isLiveStatus(latest.status) || latest.lockedAt) {
    return undefined;
  }
  return latest;
}

/** What `applyEvent` reports back to its caller. */
export interface ApplyEventResult {
  /**
   * False when no side effect ran: the event was already recorded, or it was a
   * `renewal.due` for a row that moved since the job read it.
   */
  applied: boolean;
  /** True when `(provider, providerEventId)` was already in `subscription_events`. */
  duplicate: boolean;
  /** The row as it stands after the write, when the event carried subscription state. */
  subscription?: Subscription;
  /** Which subscription email this event sent, if any. Nothing when it sent none. */
  notified?: SubscriptionNotificationKind;
}

/**
 * The event types whose side effect needs the current row even when the vendor sent none
 * with the event.
 *
 * Stripe is the reason this list exists. `invoice.paid` and `invoice.payment_failed` carry
 * an invoice, not a subscription, so `stripeSubscription` maps them with no projected row —
 * correctly, since there is no vendor subscription state in them to project. But clearing a
 * lockout and sending a dunning email both need the row, so the core reads it back rather
 * than doing nothing at all on the one event that ends a lockout.
 */
const NEEDS_CURRENT_ROW = new Set<SubscriptionEvent["type"]>([
  "payment.succeeded",
  "payment.failed",
  "trial.ending",
]);

/**
 * Apply one normalized event to the projection.
 *
 * The `subscription_events` insert comes **first**, and a conflict returns immediately. That
 * ordering is the dedupe guarantee: every side effect below it — the row write, the lock
 * clear and the emails — sits inside the guarded body, so a vendor redelivering the same
 * event id runs none of them a second time.
 *
 * The event row, the row write, the lock clear and `processedAt` commit in one transaction.
 * A failed write rolls the event row back too, so the redelivery is not a duplicate and
 * applies. The email goes after the commit, and the `reminderSentAt` stamp after the email:
 * a crash between the commit and the send loses that one email rather than sending it twice.
 */
export async function applyEvent(
  db: SubscriptionStore,
  event: SubscriptionEvent,
  now: Date = new Date(),
  policy: RenewalPolicy = renewalPolicy()
): Promise<ApplyEventResult> {
  const written = await db.transaction(async (tx) => {
    // Checked under the row lock and before the event is recorded, so a due date that moved
    // leaves no dedupe row behind to block the next sweep.
    const held =
      event.type === "renewal.due" && event.due
        ? await tx.lockSubscription({ id: event.due.subscriptionId })
        : undefined;
    const due = dueWrite(held, event, now, policy);
    if (event.type === "renewal.due" && !due) {
      return "moved";
    }

    const fresh = await tx.recordEvent({
      provider: event.provider,
      providerEventId: event.providerEventId,
      receivedAt: now,
      type: event.type,
    });

    if (!fresh) {
      return;
    }

    let row: Subscription | undefined;

    if (due) {
      row = await tx.upsertSubscription(event.subject, due);
    } else if (event.renewal) {
      row = await applyRenewalPaid(tx, event.renewal.id, event.providerEventId);
    } else if (event.subscription) {
      row = await tx.upsertSubscription(
        event.subject,
        await owned(tx, event, event.subscription, now, policy)
      );
    } else if (NEEDS_CURRENT_ROW.has(event.type)) {
      // No projected row on the event, but the side effect below needs one. See
      // `NEEDS_CURRENT_ROW`: this is the `invoice.paid` path, and it is what ends a lockout.
      row = await tx.latestSubscription(event.subject);
    }

    // A successful payment is the one event that clears a lockout: the subject paid, so
    // whatever the daily job locked is released. `lockedAt` is core-only, so no provider
    // can set or clear it by accident.
    // A renewal payment clears it in `applyRenewalPaid`, and only when it bought a period.
    if (row?.lockedAt && event.type === "payment.succeeded" && !event.renewal) {
      await tx.patchSubscription(row.id, { lockedAt: null });
      row = { ...row, lockedAt: null };
    }

    await tx.markEventProcessed(event.provider, event.providerEventId, now);
    return { subscription: row };
  });

  if (!written || written === "moved") {
    return { applied: false, duplicate: !written };
  }

  let { subscription } = written;
  let notified: SubscriptionNotificationKind | undefined;

  if (subscription) {
    // The trial reminder is once per subscription, not once per delivery. `subscription_events`
    // already stops a redelivered event id, but a vendor may legitimately send
    // `trial_will_end` twice under two ids — Stripe does, on a trial that gets extended —
    // and the subject should still get one email. `reminderSentAt` is the row-level guard
    // that covers that, and it is core-only for the same reason `lockedAt` is.
    if (event.type === "trial.ending" && !subscription.reminderSentAt) {
      const sent = await notify(
        db,
        "trial.ending",
        event.subject,
        subscription
      );
      if (sent) {
        await db.patchSubscription(subscription.id, { reminderSentAt: now });
        subscription = { ...subscription, reminderSentAt: now };
        notified = "trial.ending";
      }
    }

    // Once per due date, because the event id carries it. Nothing goes to a subscriber who
    // cancelled, or whose payment for this period already waits for a review.
    if (
      event.type === "renewal.due" &&
      subscription.status === "past_due" &&
      !(await paymentInReview(db, subscription.id))
    ) {
      const sent = await notify(db, "renewal.due", event.subject, subscription);
      if (sent) {
        notified = "renewal.due";
      }
    }

    // Every distinct failed charge is worth an email: dunning is a sequence, and the
    // lockout job three failures later is the thing that finally changes the plan.
    if (event.type === "payment.failed") {
      const sent = await notify(
        db,
        "payment.failed",
        event.subject,
        subscription
      );
      if (sent) {
        notified = "payment.failed";
      }
    }
  }

  invalidateEntitlements(event.subject);

  return {
    applied: true,
    duplicate: false,
    ...(notified === undefined ? {} : { notified }),
    ...(subscription === undefined ? {} : { subscription }),
  };
}

/**
 * Send one subscription email, and report whether it went.
 *
 * A subject with no resolvable address is a skip, not a throw. The alternative is a job
 * that fails, retries, fails again and finally dead-letters a *deleted user's* trial
 * reminder — a queue full of work that can never succeed. The state write above it has
 * already happened and is the part that matters.
 */
async function notify(
  db: SubscriptionStore,
  kind: SubscriptionNotificationKind,
  subject: BillableSubject,
  subscription: Subscription
): Promise<boolean> {
  const to = await db.recipientFor(subject);
  if (!to?.email) {
    return false;
  }
  await notifySubscription({ kind, subject, subscription, to });
  return true;
}

/**
 * The row a provider's event writes. A vendor's word is final on every row it bills. On a
 * live row that renews by payment, the paid period is the core's; see `keepPaidPeriod`.
 */
async function owned(
  tx: SubscriptionStore,
  event: SubscriptionEvent,
  input: SubscriptionInput,
  now: Date,
  policy: RenewalPolicy
): Promise<SubscriptionWrite> {
  const projected = {
    ...project(event.type, input, now),
    provider: event.provider,
  };
  // Only a provider that never bills on its own can be on such a row, so no vendor's event
  // reaches the lock below.
  if (
    event.type === "subscription.deleted" ||
    !policy.providers.includes(event.provider)
  ) {
    return projected;
  }
  const row = await tx.lockSubscription({
    providerSubscriptionId: input.providerSubscriptionId,
  });
  if (
    !row ||
    !(renewsByPayment(row, policy) || renewsByPayment(projected, policy))
  ) {
    return projected;
  }
  if (!isLiveStatus(row.status)) {
    // A cancel or a restore that read the row before it ended carries the old period. Only a
    // new checkout brings a period with time in it, and it starts without the old lock.
    const due = dueAtOf(projected);
    if (due && due <= now) {
      return projectionOf(row);
    }
    if (row.lockedAt) {
      await tx.patchSubscription(row.id, { lockedAt: null });
    }
    return projected;
  }
  const moves =
    row.plan === input.plan ||
    (canMoveTo(row, input.plan, policy) &&
      !(await paymentInReview(tx, row.id, now)));
  const kept = moves
    ? projected
    : { ...projected, billingInterval: row.billingInterval, plan: row.plan };
  return {
    ...keepPaidPeriod(kept, row, now, policy),
    provider: event.provider,
  };
}

/**
 * Fill in what the event type implies but the vendor did not spell out. A deletion is the
 * only one: providers report it with their own terminal status, and the projection stores
 * `canceled` with an `endedAt` so a later read needs no per-vendor knowledge.
 */
function project(
  type: SubscriptionEvent["type"],
  input: SubscriptionInput,
  now: Date
): SubscriptionInput {
  if (type !== "subscription.deleted") {
    return input;
  }
  return {
    ...input,
    canceledAt: input.canceledAt ?? now,
    endedAt: input.endedAt ?? now,
    status: "canceled",
  };
}

/**
 * Drop any cached entitlement answer for this subject. A no-op today, because
 * the entitlement resolver (`currentPlan` in `entitlements.ts`) memoizes per request only and a request never outlives an event. It is
 * called from the one place a plan can change, so adding a `kv` cache later (issue filed
 * after #129) is an edit to this function and to nothing else.
 */
export function invalidateEntitlements(_subject: BillableSubject): void {
  // Intentionally empty. See the doc comment.
}
