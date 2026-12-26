import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

// This file holds the subscription projection. It lands as
// `packages/db/src/schema/subscription.ts`.
//
// These tables are a **projection** of the payment provider's own record, not the record
// itself (ADR 0034). Every id that identifies a row upstream is a provider id, every write
// comes from a webhook the vendor sent, and the whole thing is rebuildable by replaying
// events. That is why `subscription` takes provider modules even though the project owns the
// schema: a move from Stripe to Polar re-subscribes customers instead of migrating rows.
//
// The column names are vendor-blind on purpose. `subscription-stripe` maps
// `@better-auth/stripe`'s own model onto them through `schema.subscription.fields`, so the
// plugin writes these names and nothing outside the provider file says "Stripe".
//
// Dates are `timestamptz`, matching `auth.ts`. The stored instant is unambiguous and
// the driver hands back a `Date` either way.
//
// Subscription owns no `db:generate`/migration step of its own: dropping this file into
// `packages/db/src/schema/` means database's existing barrel + migration scripts pick it up
// like any other table (the ADR 0020 exception — schema is database's domain even when
// another capability authors the table).

const timestamptz = (name: string) =>
  timestamp(name, { mode: "date", withTimezone: true });

export const subscriptions = pgTable(
  "subscriptions",
  {
    /**
     * Which interval the subject is paying on — "month" or "year" as the vendor words it.
     * Written by the provider, read by the admin page beside the price.
     */
    billingInterval: text("billing_interval"),
    /** Set when the vendor schedules the end, before it happens. */
    cancelAt: timestamptz("cancel_at"),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    canceledAt: timestamptz("canceled_at"),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    /** What `referenceId` names — "user" by default, "organization" with `teams`. */
    customerType: text("customer_type").notNull().default("user"),
    endedAt: timestamptz("ended_at"),
    id: text("id").primaryKey(),
    /**
     * Core-only. The lockout job sets it once a row has been `past_due` for longer than
     * `config.subscription.lockoutDays`, and `payment.succeeded` clears it. A locked row keeps its
     * status but stops entitling its plan. No provider ever writes this column.
     */
    lockedAt: timestamptz("locked_at"),
    /** The provider's raw status and anything else it wants to keep, as JSON. */
    metadata: jsonb("metadata"),
    /** End of the interval currently paid for — the renewal date the admin page shows. */
    periodEnd: timestamptz("period_end"),
    /** Start of the interval currently paid for. */
    periodStart: timestamptz("period_start"),
    /** The plan id from `packages/subscription/src/plans.ts`, not a vendor price id. */
    plan: text("plan").notNull(),
    /**
     * The provider whose event wrote this row, matching `SubscriptionProvider.name`. The
     * core fills it, never a provider. Null until the first event, and on rows from before
     * the column existed: such a row never renews by payment.
     */
    provider: text("provider"),
    providerCustomerId: text("provider_customer_id").notNull(),
    /** The vendor's id for a pending plan change, when it schedules one. */
    providerScheduleId: text("provider_schedule_id"),
    providerSubscriptionId: text("provider_subscription_id").notNull(),
    /** The billable subject's id. See CONTEXT.md → "Billable subject". */
    referenceId: text("reference_id").notNull(),
    /** Core-only. Set when the trial-ending reminder went out, so a replay sends no second one. */
    reminderSentAt: timestamptz("reminder_sent_at"),
    seats: integer("seats"),
    /** One of the normalized statuses in `packages/subscription/src/provider.ts`. */
    status: text("status").notNull(),
    trialEnd: timestamptz("trial_end"),
    trialStart: timestamptz("trial_start"),
    updatedAt: timestamptz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    // The vendor's subscription id is the row's identity, so a redelivered webhook
    // converges on one row instead of inserting a second.
    uniqueIndex("subscriptions_provider_subscription_id_uidx").on(
      table.providerSubscriptionId
    ),
    // Every entitlement check is a read by subject, so this index is the hot path.
    index("subscriptions_reference_id_idx").on(
      table.referenceId,
      table.customerType
    ),
  ]
);

export const subscriptionEvents = pgTable(
  "subscription_events",
  {
    /** The provider name, matching `SubscriptionProvider.name`. Half of the primary key. */
    provider: text("provider").notNull(),
    /** The vendor's own event id, verbatim. The other half. */
    providerEventId: text("provider_event_id").notNull(),
    /** Stamped once the side effects finished. Null means the job is still in flight. */
    processedAt: timestamptz("processed_at"),
    receivedAt: timestamptz("received_at").notNull().defaultNow(),
    type: text("type").notNull(),
  },
  (table) => [
    // The dedupe key, and the reason a redelivered event runs no side effect twice: the
    // insert conflicts and `applyEvent` returns before it touches anything else. It is the
    // primary key rather than a unique index so the conflict is unavoidable by any writer.
    //
    // The table is never pruned. It grows by a handful of rows per subscription per month,
    // which is the price of the dedupe guarantee surviving a vendor's redelivery window.
    primaryKey({ columns: [table.provider, table.providerEventId] }),
  ]
);

// One attempt to renew a plan with `renewal: "payment"`. Not a projection: the project is the
// only record of what a subscriber was quoted. `payments.reference_id` holds this row's id.
// It is separate from the payment because the quote has to exist before the payment does, and
// `subscription` does not depend on `payment`, so there is no foreign key to it.
export const subscriptionRenewals = pgTable(
  "subscription_renewals",
  {
    /** The quote in minor units, as it stood when the subscriber asked. */
    amount: integer("amount").notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    currency: text("currency").notNull(),
    /** The end of the period this renewal follows. */
    dueAt: timestamptz("due_at").notNull(),
    id: text("id").primaryKey(),
    /** monthly | yearly. */
    interval: text("interval").notNull(),
    method: text("method").notNull(),
    /** What the payer does next, as `payment` answered it, so a reload shows it again. */
    next: jsonb("next"),
    /** The `payments` row, once `payment` has created it. */
    paymentId: text("payment_id"),
    plan: text("plan").notNull(),
    /** Why it closed or was refused. */
    reason: text("reason"),
    /** open | closed | applied | refused. */
    status: text("status").notNull(),
    /** Set under the row lock when the payer sends a transaction id. */
    submittedAt: timestamptz("submitted_at"),
    subscriptionId: text("subscription_id")
      .notNull()
      .references(() => subscriptions.id),
    updatedAt: timestamptz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    // One open attempt per subscription. This index, not a read, is what stops two requests
    // from opening two payments for one period.
    uniqueIndex("subscription_renewals_open_uidx")
      .on(table.subscriptionId)
      .where(sql`status = 'open'`),
    index("subscription_renewals_subscription_id_idx").on(
      table.subscriptionId,
      table.createdAt
    ),
  ]
);
