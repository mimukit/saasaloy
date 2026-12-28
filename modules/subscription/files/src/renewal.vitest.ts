// Tests for renewing a plan through a payment, written as attacks: pay twice, open two, pay
// late, cancel or change plan under an open payment, run the job twice, act for someone else.
//
// The fakes hold the two rules the database holds in a project: one open renewal per
// subscription, and one row per event id. `transaction` rolls back on a throw. A real race
// needs a real Postgres; the QA plan runs those.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { definePlans, defineSubscription } from "./define";
import { setSubscriptionEnqueuer } from "./enqueue";
import { reviveEvent } from "./jobs/event-handler";
import type { SubscriptionEventPayload } from "./jobs/event-handler";
import { runPastDueLockout } from "./jobs/past-due-lockout";
import { runRenewalDue } from "./jobs/renewal-due";
import { setSubscriptionNotifier } from "./notify";
import {
  setRenewalPaymentHandler,
  settleRenewalPayment,
  renewalPaymentListener,
} from "./payment-listener";
import { SubscriptionError } from "./provider";
import type {
  BillableSubject,
  Subscription,
  SubscriptionEvent,
  SubscriptionProvider,
} from "./provider";
import {
  addInterval,
  assertPlanChange,
  readRenewal,
  renewalDueEvent,
  startRenewal,
  submitRenewal,
} from "./renewal";
import type {
  Renewal,
  RenewalNext,
  RenewalPayment,
  RenewalPayments,
  RenewalPolicy,
} from "./renewal";
import { applyEvent } from "./subscription";
import type { SubscriptionStore } from "./subscription";

const DAY = 24 * 60 * 60 * 1000;
const START = new Date("2026-09-01T00:00:00.000Z");
const END = new Date("2026-10-01T00:00:00.000Z");
const NEXT_END = new Date("2026-11-01T00:00:00.000Z");
const ADA: BillableSubject = { customerType: "user", referenceId: "ada" };
const BOB: BillableSubject = { customerType: "user", referenceId: "bob" };

function plansAt(amount: number) {
  return definePlans([
    { id: "free", name: "Free" },
    {
      id: "pro",
      name: "Pro",
      price: {
        monthly: { amount, currency: "BDT" },
        yearly: { amount: amount * 10, currency: "BDT" },
      },
      renewal: "payment",
    },
    {
      id: "max",
      name: "Max",
      price: { monthly: { amount: 99_900, currency: "BDT" } },
      renewal: "payment",
    },
    {
      id: "vendor",
      name: "V",
      providerIds: { stripe: { monthly: "price_1" } },
    },
  ]);
}
const POLICY: RenewalPolicy = {
  plans: plansAt(49_900),
  providers: ["console"],
};

function days(from: Date, count: number): Date {
  return new Date(from.getTime() + count * DAY);
}

function row(overrides: Partial<Subscription> = {}): Subscription {
  return {
    billingInterval: "month",
    cancelAtPeriodEnd: false,
    createdAt: START,
    customerType: "user",
    id: "s_ada",
    lockedAt: null,
    periodEnd: END,
    periodStart: START,
    plan: "pro",
    provider: "console",
    providerCustomerId: "cus_ada",
    providerSubscriptionId: "sub_ada",
    referenceId: "ada",
    status: "active",
    updatedAt: START,
    ...overrides,
  };
}

const mail: string[] = [];
const errors: unknown[][] = [];

/** One world: the subscription tables, the payments table, and the listener between them. */
function world(seed: Subscription[] = [row()]) {
  let rows = seed.map((entry) => ({ ...entry }));
  let renewals: Renewal[] = [];
  let events = new Set<string>();
  const payments = new Map<string, RenewalPayment>();
  /** The clock the fakes stamp with. */
  let now = days(END, -3);
  let count = 0;
  const calls = { create: 0 };

  const store: SubscriptionStore = {
    async transaction(body) {
      const before = { events, renewals, rows };
      rows = structuredClone(rows);
      renewals = structuredClone(renewals);
      events = new Set(events);
      try {
        return await body(store);
      } catch (error) {
        ({ events, renewals, rows } = before);
        throw error;
      }
    },
    findRenewal: (id) =>
      Promise.resolve(renewals.find((entry) => entry.id === id)),
    findSubscription: (id) =>
      Promise.resolve(rows.find((entry) => entry.id === id)),
    insertRenewal(input) {
      if (
        renewals.some(
          (entry) =>
            entry.status === "open" &&
            entry.subscriptionId === input.subscriptionId
        )
      ) {
        return Promise.resolve(undefined);
      }
      count += 1;
      const renewal: Renewal = {
        ...input,
        createdAt: now,
        id: `r_${String(count)}`,
        next: null,
        paymentId: null,
        reason: null,
        status: "open",
        submittedAt: null,
        updatedAt: now,
      };
      renewals.push(renewal);
      return Promise.resolve(renewal);
    },
    latestRenewal: (id) =>
      Promise.resolve(
        renewals.findLast((entry) => entry.subscriptionId === id)
      ),
    latestSubscription: (subject) =>
      Promise.resolve(
        rows.findLast((entry) => entry.referenceId === subject.referenceId)
      ),
    lockSubscription: (by) =>
      Promise.resolve(
        rows.find((entry) =>
          "id" in by
            ? entry.id === by.id
            : entry.providerSubscriptionId === by.providerSubscriptionId
        )
      ),
    markEventProcessed: () => Promise.resolve(),
    pastDueSince: (before) =>
      Promise.resolve(
        rows.filter(
          (entry) =>
            entry.status === "past_due" &&
            !entry.lockedAt &&
            entry.updatedAt < before
        )
      ),
    patchSubscription(id, patch) {
      rows = rows.map((entry) =>
        entry.id === id ? { ...entry, ...patch } : entry
      );
      return Promise.resolve();
    },
    recipientFor: () => Promise.resolve({ email: "ada@example.com" }),
    recordEvent(record) {
      const key = `${record.provider}:${record.providerEventId}`;
      if (events.has(key)) {
        return Promise.resolve(false);
      }
      events.add(key);
      return Promise.resolve(true);
    },
    renewalPayment: (id) => Promise.resolve(payments.get(id)),
    renewalsDue: (at, plans, providers) =>
      Promise.resolve(
        rows.filter((entry) => {
          const due =
            (entry.status === "trialing" ? entry.trialEnd : null) ??
            entry.periodEnd;
          return (
            plans.includes(entry.plan) &&
            providers.includes(entry.provider ?? "") &&
            due !== null &&
            due !== undefined &&
            due <= at &&
            (["active", "trialing"].includes(entry.status) ||
              (entry.status === "past_due" && entry.cancelAtPeriodEnd === true))
          );
        })
      ),
    unsettledRenewals: () =>
      Promise.resolve(
        [...payments.values()].flatMap((payment) => {
          const renewal = renewals.find(
            (entry) => entry.id === payment.referenceId
          );
          const missed =
            payment.status === "successful"
              ? ["open", "closed"]
              : ["failed", "cancelled"].includes(payment.status)
                ? ["open"]
                : [];
          return renewal && missed.includes(renewal.status)
            ? [
                {
                  payment,
                  renewalId: renewal.id,
                  subscriptionId: renewal.subscriptionId,
                },
              ]
            : [];
        })
      ),
    updateRenewal(id, from, patch) {
      const at = renewals.findIndex(
        (entry) => entry.id === id && from.includes(entry.status)
      );
      if (at === -1) {
        return Promise.resolve(false);
      }
      renewals[at] = { ...(renewals[at] as Renewal), ...patch };
      return Promise.resolve(true);
    },
    upsertSubscription(subject, input) {
      const at = rows.findIndex(
        (entry) => entry.providerSubscriptionId === input.providerSubscriptionId
      );
      const written: Subscription = {
        ...(rows[at] ?? row({ id: `s_${subject.referenceId}` })),
        ...input,
        customerType: subject.customerType,
        referenceId: subject.referenceId,
        updatedAt: input.updatedAt ?? now,
      };
      if (at === -1) {
        rows.push(written);
      } else {
        rows[at] = written;
      }
      return Promise.resolve(written);
    },
  };

  // The queue as `queue-memory` runs it: inline, through the JSON a real queue would carry.
  setSubscriptionEnqueuer(async (event) => {
    const message = JSON.stringify(event);
    const wire = JSON.parse(message) as SubscriptionEventPayload;
    await applyEvent(store, reviveEvent(wire), now, POLICY);
  });
  setRenewalPaymentHandler((change) => settleRenewalPayment(store, change));
  const listen = renewalPaymentListener();

  /** Move a payment and tell the listener, unless `quiet`: a listener that failed. */
  async function move(
    id: string,
    status: RenewalPayment["status"],
    quiet = false
  ) {
    const payment = { ...(payments.get(id) as RenewalPayment), status };
    if (status === "successful") {
      payment.settledAt = now;
    }
    payments.set(id, payment);
    if (!quiet) {
      await listen({}, { payment, to: status });
    }
  }

  const behaviour: {
    next: RenewalNext;
    onCreate?: (paymentId: string) => Promise<void>;
  } = {
    next: {
      instructions: { fields: [{ id: "transactionId", label: "ID" }] },
      kind: "instructions",
    },
  };
  const client: RenewalPayments = {
    async create(input) {
      calls.create += 1;
      const id = `p_${String(calls.create)}`;
      payments.set(id, {
        amount: input.amount,
        id,
        referenceId: input.renewalId,
        referenceType: "subscription",
        refundedAmount: 0,
        settledAt: null,
        status: "pending",
      });
      await behaviour.onCreate?.(id);
      return { next: behaviour.next, paymentId: id };
    },
    methods: () => [
      { id: "bkash", label: "bKash" },
      { id: "nagad", label: "Nagad" },
    ],
    submit: (paymentId) => move(paymentId, "submitted"),
  };

  return {
    behaviour,
    calls,
    client,
    listen,
    move,
    payments,
    store,
    at(when: Date) {
      now = when;
    },
    renew: (method = "bkash", policy = POLICY, subject = ADA) =>
      startRenewal(
        store,
        client,
        { method, subject, userId: subject.referenceId, windowDays: 7 },
        now,
        policy
      ),
    submit: (renewalId: string, subject = ADA) =>
      submitRenewal(store, client, { renewalId, subject, submission: {} }, now),
    sweep: () => runRenewalDue(store, now, POLICY),
    change: (plan: string, policy = POLICY) =>
      assertPlanChange(store, ADA, plan, 7, now, policy),
    view: (subject = ADA) => readRenewal(store, subject, 7, now, POLICY),
    apply: (event: SubscriptionEvent) => applyEvent(store, event, now, POLICY),
    get row() {
      return rows[0] as Subscription;
    },
    get renewals() {
      return renewals;
    },
    get rows() {
      return rows;
    },
  };
}

/** What `subscription-console` mints: an absolute projection, with a fresh period. */
function changed(
  from: Subscription,
  over: Partial<Subscription>,
  id: string
): SubscriptionEvent {
  return {
    occurredAt: new Date(),
    provider: "console",
    providerEventId: id,
    subject: { customerType: "user", referenceId: from.referenceId },
    subscription: {
      billingInterval: from.billingInterval,
      cancelAtPeriodEnd: from.cancelAtPeriodEnd,
      periodEnd: from.periodEnd,
      periodStart: from.periodStart,
      plan: from.plan,
      providerCustomerId: from.providerCustomerId,
      providerSubscriptionId: from.providerSubscriptionId,
      status: from.status,
      ...over,
    },
    type: "subscription.changed",
  };
}

/** Matches a `SubscriptionError` with this code. */
const code = (expected: string) =>
  expect.toSatisfy(
    (error: unknown) =>
      error instanceof SubscriptionError && error.code === expected
  );

beforeEach(() => {
  mail.length = 0;
  errors.length = 0;
  setSubscriptionNotifier((notification) => {
    mail.push(notification.kind);
    return Promise.resolve();
  });
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    errors.push(args);
  });
});

describe("a paid renewal", () => {
  it("extends the period by one interval, from the old end", async () => {
    const w = world();
    const { renewalId } = await w.renew();
    await w.submit(renewalId);

    expect(w.row.periodEnd, "a submission extends nothing").toStrictEqual(END);

    await w.move("p_1", "successful");

    expect(w.row.periodStart).toStrictEqual(END);
    expect(w.row.periodEnd).toStrictEqual(NEXT_END);
    expect(w.row.status).toBe("active");
    expect(w.renewals[0]?.status).toBe("applied");
    expect(w.row.provider, "the row keeps its own provider").toBe("console");
  });

  it("extends once, however often the payment is reported", async () => {
    const w = world();
    await w.renew();
    await w.move("p_1", "successful");
    await w.move("p_1", "successful");
    await w.sweep();
    await w.sweep();

    expect(w.row.periodEnd).toStrictEqual(NEXT_END);
  });

  it("charges a year for a yearly subscription", async () => {
    const w = world([row({ billingInterval: "year" })]);
    await w.renew();

    expect(w.payments.get("p_1")?.amount).toBe(499_000);

    await w.move("p_1", "successful");

    expect(w.row.periodEnd).toStrictEqual(new Date("2027-10-01T00:00:00.000Z"));
  });

  it("is applied when the provider settles it inside create", async () => {
    const w = world();
    w.behaviour.next = { kind: "settled" };
    w.behaviour.onCreate = (id) => w.move(id, "successful");

    const { next } = await w.renew();

    expect(next.kind).toBe("settled");
    expect(w.row.periodEnd).toStrictEqual(NEXT_END);
    expect(w.renewals[0]?.status).toBe("applied");
  });

  it("is applied by the job when the listener failed", async () => {
    const w = world();
    await w.renew();
    await w.move("p_1", "successful", true);
    w.at(days(END, 1));

    const result = await w.sweep();

    expect(result).toStrictEqual({ due: 0, settled: 1 });
    expect(w.row.periodEnd).toStrictEqual(NEXT_END);
    expect(mail, "nobody who paid is told to pay").toStrictEqual([]);
  });

  it("applies nothing when the payments table does not say successful", async () => {
    const w = world();
    const { renewalId } = await w.renew();
    const payment = w.payments.get("p_1") as RenewalPayment;

    // A listener that ran for a change which was then rolled back.
    await expect(w.listen({}, { payment, to: "successful" })).rejects.toThrow(
      code("provider_error")
    );
    expect(w.row.periodEnd).toStrictEqual(END);

    // The failed event left no dedupe row, so the real one still applies.
    await w.move("p_1", "successful");

    expect(w.row.periodEnd).toStrictEqual(NEXT_END);
    expect(w.renewals.find((r) => r.id === renewalId)?.status).toBe("applied");
  });

  it("does not pay a renewal with some other payment", async () => {
    const w = world();
    const { renewalId } = await w.renew();
    w.payments.set("p_order", {
      ...(w.payments.get("p_1") as RenewalPayment),
      id: "p_order",
      referenceId: renewalId,
      referenceType: "order",
      status: "successful",
    });

    await expect(
      w.apply({
        occurredAt: new Date(),
        provider: "payment",
        providerEventId: "p_order",
        renewal: { id: renewalId },
        subject: ADA,
        type: "payment.succeeded",
      })
    ).rejects.toThrow(code("provider_error"));
    expect(w.row.periodEnd).toStrictEqual(END);
  });

  it("extends nothing when it was fully refunded before it applied", async () => {
    const w = world();
    await w.renew();
    await w.move("p_1", "successful", true);
    const payment = w.payments.get("p_1") as RenewalPayment;
    w.payments.set("p_1", { ...payment, refundedAmount: payment.amount });
    await w.sweep();

    expect(w.row.periodEnd).toStrictEqual(END);
    expect(w.renewals[0]?.reason).toBe("refunded");
  });
});

describe("two renewals for one period", () => {
  it("hands the open payment back instead of opening a second", async () => {
    const w = world();
    const first = await w.renew();

    await expect(w.renew()).resolves.toStrictEqual(first);
    expect(w.calls.create).toBe(1);
  });

  it("refuses a second request while the first is still creating", async () => {
    const w = world();
    let second: unknown;
    w.behaviour.onCreate = async () => {
      w.behaviour.onCreate = undefined;
      second = await w.renew().catch((error: unknown) => error);
    };
    await w.renew();

    expect(second).toStrictEqual(code("conflict"));
    expect(w.calls.create).toBe(1);
  });

  it("refuses a second payment while staff review the first", async () => {
    const w = world();
    const { renewalId } = await w.renew();
    await w.submit(renewalId);

    await expect(w.renew("nagad")).rejects.toThrow(code("conflict"));
  });

  it("refuses a second payment or submission while the first is being sent", async () => {
    const w = world();
    const { renewalId } = await w.renew();
    const submit = w.client.submit.bind(w.client);
    const crossed: unknown[] = [];
    w.client.submit = async (id, input) => {
      crossed.push(
        await w.renew("nagad").catch((error: unknown) => error),
        await w.submit(renewalId).catch((error: unknown) => error)
      );
      await submit(id, input);
    };
    await w.submit(renewalId);

    expect(crossed).toStrictEqual([code("conflict"), code("conflict")]);
    expect(w.payments.size).toBe(1);
  });

  it("refuses a new payment while a received one is being applied", async () => {
    const w = world();
    await w.renew();
    await w.move("p_1", "successful", true);

    await expect(w.renew()).rejects.toThrow(code("conflict"));
  });

  it("opens no second period early once the first is paid", async () => {
    const w = world();
    await w.renew();
    await w.move("p_1", "successful");

    await expect(w.renew()).rejects.toThrow(code("invalid_request"));
  });

  it("gives a replaced payment its own period when it is paid anyway", async () => {
    const w = world();
    await w.renew("bkash");
    await w.renew("nagad");

    expect(w.renewals.map((r) => r.status)).toStrictEqual(["closed", "open"]);

    await w.move("p_1", "successful");

    expect(w.renewals[1]?.status, "nobody is asked again").toBe("closed");

    await w.move("p_2", "successful");

    expect(w.row.periodEnd).toStrictEqual(new Date("2026-12-01T00:00:00.000Z"));
  });

  it("starts again after a request that died before it made a payment", async () => {
    const w = world();
    const create = w.client.create.bind(w.client);
    w.client.create = () => new Promise(() => {});
    void w.renew();
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    w.client.create = create;

    await expect(w.renew()).rejects.toThrow(code("conflict"));

    w.at(days(END, -2));
    await w.renew();

    expect(w.renewals.map((r) => r.reason)).toStrictEqual([
      "not_started",
      null,
    ]);
  });
});

describe("a renewal that is not paid", () => {
  it("leaves a rejected subscription alone, and lets it run past due and lock", async () => {
    const w = world();
    const { renewalId } = await w.renew();
    await w.submit(renewalId);
    await w.move("p_1", "failed");

    expect(w.row.periodEnd).toStrictEqual(END);
    expect(w.row.status).toBe("active");
    expect((await w.view())?.lastFailed).toBe(true);

    w.at(days(END, 1));
    await w.sweep();

    expect(w.row.status).toBe("past_due");
    expect(mail).toStrictEqual(["renewal.due"]);

    w.at(days(END, 16));
    await runPastDueLockout(w.store, days(END, 16), 14);

    expect(w.row.lockedAt).toBeTruthy();
  });

  it("can be tried again after a rejection", async () => {
    const w = world();
    await w.renew();
    await w.move("p_1", "failed");
    await w.renew();
    await w.move("p_2", "successful");

    expect(w.row.periodEnd).toStrictEqual(NEXT_END);
  });

  it("closes when the payment could not be created", async () => {
    const w = world();
    w.behaviour.onCreate = () => Promise.reject(new Error("gateway down"));

    await expect(w.renew()).rejects.toThrow(/gateway down/u);
    expect(w.renewals[0]?.status).toBe("closed");

    w.behaviour.onCreate = undefined;
    await w.renew();
  });
});

describe("the renewal-due job", () => {
  it("marks a row once, however often it runs", async () => {
    const w = world();
    w.at(days(END, 1));
    const [a, b] = await Promise.all([w.sweep(), w.sweep()]);
    await w.sweep();

    expect(a.due + b.due).toBe(1);
    expect(w.row.status).toBe("past_due");
    expect(mail).toStrictEqual(["renewal.due"]);
    expect(w.row.updatedAt, "the grace window is fixed").toStrictEqual(
      days(END, 1)
    );
  });

  it("does nothing before the period ends", async () => {
    const w = world();

    await expect(w.sweep()).resolves.toStrictEqual({ due: 0, settled: 0 });
  });

  it("does not mark a row that was paid after the job read it", async () => {
    const w = world();
    const stale = renewalDueEvent(w.row);
    await w.renew();
    await w.move("p_1", "successful");
    w.at(days(END, 1));

    const result = await w.apply(stale);

    expect(result.applied).toBe(false);
    expect(w.row.status).toBe("active");
  });

  it("sends no reminder to a subscriber whose payment is under review", async () => {
    const w = world();
    const { renewalId } = await w.renew();
    await w.submit(renewalId);
    w.at(days(END, 1));
    await w.sweep();

    expect(w.row.status).toBe("past_due");
    expect(mail).toStrictEqual([]);
  });

  it("starts the paid period where the trial ended", async () => {
    const trialEnd = days(START, 14);
    const w = world([row({ status: "trialing", trialEnd, trialStart: START })]);
    w.at(days(trialEnd, 1));
    await w.sweep();

    expect(w.row.status).toBe("past_due");

    await w.renew();
    await w.move("p_1", "successful");

    expect(w.row.periodStart).toStrictEqual(trialEnd);
    expect(w.row.periodEnd).toStrictEqual(addInterval(trialEnd, "monthly"));
  });

  it("ends a subscription that was set to cancel", async () => {
    const w = world([row({ cancelAtPeriodEnd: true })]);
    w.at(days(END, 1));
    await w.sweep();

    expect(w.row.status).toBe("canceled");
    expect(w.row.endedAt).toStrictEqual(END);
    expect(mail).toStrictEqual([]);
  });

  it("goes on after a row that fails, and reports it", async () => {
    const w = world([
      row(),
      row({
        id: "s_bob",
        providerSubscriptionId: "sub_bob",
        referenceId: "bob",
      }),
    ]);
    w.at(days(END, 1));
    const upsert = w.store.upsertSubscription.bind(w.store);
    w.store.upsertSubscription = (subject, input) =>
      subject.referenceId === "ada"
        ? Promise.reject(new Error("db"))
        : upsert(subject, input);

    await expect(w.sweep()).rejects.toThrow(AggregateError);
    expect(w.rows[1]?.status).toBe("past_due");
  });
});

describe("a payment confirmed late", () => {
  it("counts the grace days as used", async () => {
    const w = world();
    await w.renew();
    w.at(days(END, 5));
    await w.sweep();
    await w.move("p_1", "successful");

    expect(w.row.periodEnd).toStrictEqual(NEXT_END);
    expect(w.row.status).toBe("active");
  });

  it("gives back the days the subject was locked out, and unlocks", async () => {
    const lockedAt = days(END, 15);
    const w = world([row({ lockedAt, status: "past_due" })]);
    w.at(days(END, 40));
    await w.renew();
    await w.move("p_1", "successful");

    expect(w.row.lockedAt).toBeNull();
    expect(w.row.periodStart).toStrictEqual(days(END, 25));
    expect(
      (w.row.periodEnd as Date) > days(END, 40),
      "time is left to use"
    ).toBeTruthy();
  });

  it("is not locked by a sweep that read the row before the payment", async () => {
    const w = world([row({ status: "past_due", updatedAt: days(END, 1) })]);
    w.at(days(END, 20));
    const stale = await w.store.pastDueSince(days(END, 6));
    w.store.pastDueSince = () => Promise.resolve(stale);
    await w.renew();
    await w.move("p_1", "successful");

    const result = await runPastDueLockout(w.store, days(END, 20), 14);

    expect(result.locked).toBe(0);
    expect(w.row.lockedAt).toBeNull();
    expect(mail).toStrictEqual([]);
  });
});

describe("a cancel around a renewal", () => {
  it("keeps the paid period and still ends after it", async () => {
    const w = world();
    const { renewalId } = await w.renew();
    await w.submit(renewalId);
    await w.apply(changed(w.row, { cancelAtPeriodEnd: true }, "e1"));
    await w.move("p_1", "successful");

    expect(w.row.periodEnd).toStrictEqual(NEXT_END);
    expect(w.row.cancelAtPeriodEnd).toBe(true);
    expect(w.row.cancelAt).toStrictEqual(NEXT_END);
  });

  it("does not revive a subscription that has ended", async () => {
    const w = world();
    const { renewalId } = await w.renew();
    await w.submit(renewalId);
    await w.apply(changed(w.row, { cancelAtPeriodEnd: true }, "e1"));
    w.at(days(END, 1));
    await w.sweep();
    await w.move("p_1", "successful");

    expect(w.row.status).toBe("canceled");
    expect(w.row.periodEnd).toStrictEqual(END);
    expect(w.renewals[0]?.status).toBe("refused");
    expect(w.renewals[0]?.reason).toBe("canceled");
    expect(String(errors[0]?.[0])).toMatch(/p_1 .*Refund it/u);
  });

  it("does not lose the extension to a cancel that read the old row", async () => {
    const w = world();
    const stale = { ...w.row };
    await w.renew();
    await w.move("p_1", "successful");
    await w.apply(changed(stale, { cancelAtPeriodEnd: true }, "e1"));

    expect(w.row.periodEnd).toStrictEqual(NEXT_END);
    expect(w.row.cancelAt).toStrictEqual(NEXT_END);
  });

  it("does not revive an ended row with a cancel that was still queued", async () => {
    const w = world([row({ cancelAtPeriodEnd: true })]);
    const stale = { ...w.row };
    w.at(days(END, 1));
    await w.sweep();
    await w.apply(changed(stale, {}, "e1"));

    expect(w.row.status).toBe("canceled");
  });

  it("starts a new checkout without the lock of the one that ended", async () => {
    const w = world([row({ lockedAt: END, status: "canceled" })]);
    w.at(days(END, 2));
    await w.apply(
      changed(w.row, { periodEnd: days(END, 32), status: "active" }, "e1")
    );

    expect(w.row.status).toBe("active");
    expect(w.row.lockedAt).toBeNull();
  });

  it("is not ended by the job while its paid renewal fails to apply", async () => {
    const w = world([row({ cancelAtPeriodEnd: true })]);
    const cancelled = { ...w.row };
    w.row.cancelAtPeriodEnd = false;
    await w.renew();
    await w.move("p_1", "successful", true);
    w.row.cancelAtPeriodEnd = cancelled.cancelAtPeriodEnd;
    w.at(days(END, 1));
    const read = w.store.findSubscription;
    w.store.findSubscription = () => Promise.reject(new Error("db"));

    await expect(w.sweep()).rejects.toThrow(AggregateError);
    expect(w.row.status).toBe("active");

    w.store.findSubscription = read;
    await w.sweep();

    expect(w.row.periodEnd).toStrictEqual(NEXT_END);
  });

  it("refuses to renew what is set to cancel", async () => {
    const w = world([row({ cancelAtPeriodEnd: true })]);

    await expect(w.renew()).rejects.toThrow(code("invalid_request"));
    expect((await w.view())?.canRenew).toBe(false);
  });

  it("does not restart the grace window through cancel and restore", async () => {
    const w = world([row({ status: "past_due", updatedAt: days(END, 1) })]);
    w.at(days(END, 10));
    await w.apply(changed(w.row, { cancelAtPeriodEnd: true }, "e1"));
    await w.apply(changed(w.row, { cancelAtPeriodEnd: false }, "e2"));

    expect(w.row.updatedAt).toStrictEqual(days(END, 1));
  });
});

describe("a plan or price change around a renewal", () => {
  it("gives no free period on a plan change", async () => {
    const w = world();
    await w.apply(
      changed(
        w.row,
        { periodEnd: days(END, 60), periodStart: END, plan: "max" },
        "e1"
      )
    );

    expect(w.row.plan).toBe("max");
    expect((w.row.periodEnd as Date) <= END).toBeTruthy();
  });

  it("does not turn past_due active on a plan change", async () => {
    const w = world([row({ status: "past_due" })]);
    await w.apply(changed(w.row, { plan: "max", status: "active" }, "e1"));

    expect(w.row.status).toBe("past_due");
  });

  it("does not extend a dearer plan with the cheaper plan's payment", async () => {
    const w = world();
    await w.renew();
    await w.apply(changed(w.row, { plan: "max" }, "e1"));
    const end = w.row.periodEnd;
    await w.move("p_1", "successful");

    expect(w.row.periodEnd).toStrictEqual(end);
    expect(w.renewals[0]?.reason).toBe("plan_changed");
  });

  it("quotes the new plan again, and takes no submission for the old one", async () => {
    const w = world();
    const { renewalId } = await w.renew();
    await w.apply(changed(w.row, { plan: "max" }, "e1"));

    await expect(w.submit(renewalId)).rejects.toThrow(code("conflict"));

    await w.renew();

    expect(w.payments.get("p_2")?.amount).toBe(99_900);
  });

  for (const [name, seed] of [
    ["a live", {}],
    ["a locked-out", { lockedAt: days(END, -4), status: "past_due" }],
  ] as const) {
    it(`keeps ${name} subscriber's plan while a payment is under review`, async () => {
      const w = world([row(seed)]);
      const { renewalId } = await w.renew();
      await w.change("max");
      await w.submit(renewalId);

      await expect(w.change("max")).rejects.toThrow(code("conflict"));

      // An event that was on its way already.
      await w.apply(changed(w.row, { plan: "max", status: "active" }, "e1"));
      await w.move("p_1", "successful");

      expect(w.row.plan).toBe("pro");
      expect(w.renewals[0]?.status).toBe("applied");
      expect(w.row.lockedAt ?? null).toBeNull();
    });
  }

  it("holds the plan from the moment a submission starts", async () => {
    const w = world();
    const { renewalId } = await w.renew();
    const submit = w.client.submit.bind(w.client);
    w.client.submit = async (id, input) => {
      await w.apply(changed(w.row, { plan: "max" }, "e1"));
      await submit(id, input);
    };
    await w.submit(renewalId);
    await w.move("p_1", "successful");

    expect(w.row.plan).toBe("pro");
    expect(w.row.periodEnd).toStrictEqual(NEXT_END);
  });

  it("lets go of the plan when the submission was refused", async () => {
    const w = world();
    const { renewalId } = await w.renew();
    w.client.submit = () => Promise.reject(new Error("bad id"));

    await expect(w.submit(renewalId)).rejects.toThrow(/bad id/u);

    await w.change("max");
  });

  it("gives no free period on a detour through a vendor plan", async () => {
    const w = world([row({ status: "past_due", updatedAt: days(END, 1) })]);
    w.at(days(END, 13));
    const late = { ...w.row };

    await expect(w.change("vendor")).rejects.toThrow(code("invalid_request"));

    const free = {
      periodEnd: days(END, 60),
      status: "trialing" as const,
      trialEnd: days(END, 30),
    };
    await w.apply(changed(w.row, { ...free, plan: "vendor" }, "e1"));

    expect(w.row.plan).toBe("pro");

    await w.apply(changed(w.row, { ...free, plan: "pro" }, "e2"));

    expect(w.row.plan).toBe("pro");
    expect(w.row.status).toBe("past_due");
    expect(w.row.periodEnd).toStrictEqual(late.periodEnd);
    expect(w.row.updatedAt).toStrictEqual(late.updatedAt);
  });

  it("lets a payer down only when renewal opens, so two clicks cost no paid time", async () => {
    const w = world([row({ plan: "max" })]);
    w.at(days(END, -20));

    await expect(w.change("pro")).rejects.toThrow(code("invalid_request"));

    w.at(days(END, -7));
    await w.change("pro");
  });

  it("compares a yearly payer's own price with a plan sold by the month", async () => {
    const w = world([row({ billingInterval: "year" })]);
    const now = days(END, -20);
    w.at(now);
    await w.apply(changed(w.row, { plan: "max" }, "e1"));
    // 499.00 a month, paid as 4,990 a year, against 999 a month.
    const ratio = 99_900 / (499_000 / 12);

    expect((w.row.periodEnd as Date).getTime() - now.getTime()).toBe(
      Math.floor((20 * DAY) / ratio)
    );
  });

  it("makes the paid time worth the same on a dearer plan, and no more on a cheaper", async () => {
    const w = world();
    const now = days(END, -20);
    w.at(now);
    await w.apply(changed(w.row, { plan: "max" }, "e1"));
    const left = (w.row.periodEnd as Date).getTime() - now.getTime();

    expect(left).toBe(Math.floor((20 * DAY) / (99_900 / 49_900)));

    const end = w.row.periodEnd;
    await w.apply(changed(w.row, { plan: "pro" }, "e2"));

    expect(w.row.periodEnd).toStrictEqual(end);
  });

  it("replaces an unpaid quote after a price change, and honours a paid one", async () => {
    const dearer = { ...POLICY, plans: plansAt(59_900) };
    const w = world();
    await w.renew("bkash", dearer);
    await w.renew("bkash", POLICY);

    expect(w.payments.get("p_2")?.amount).toBe(49_900);

    // Paid at the old price: the quote stands.
    await w.move("p_1", "successful");

    expect(w.row.periodEnd).toStrictEqual(NEXT_END);
  });
});

describe("someone else's subscription", () => {
  const both = () => [
    row(),
    row({
      id: "s_bob",
      periodEnd: days(END, 90),
      providerSubscriptionId: "sub_bob",
      referenceId: "bob",
    }),
  ];

  it("cannot be submitted for", async () => {
    const w = world(both());
    const { renewalId } = await w.renew();

    await expect(w.submit(renewalId, BOB)).rejects.toThrow(code("not_found"));
    await expect(w.submit("r_nope", BOB)).rejects.toThrow(code("not_found"));
    expect(w.payments.get("p_1")?.status).toBe("pending");
  });

  it("is not renewed by a caller whose own is not due", async () => {
    const w = world(both());

    await expect(w.renew("bkash", POLICY, BOB)).rejects.toThrow(
      code("invalid_request")
    );
    expect(w.calls.create).toBe(0);
  });

  it("has nothing to renew for a caller with no subscription", async () => {
    const w = world([]);

    await expect(w.renew()).rejects.toThrow(code("not_found"));
    await expect(w.view()).resolves.toBeNull();
  });
});

describe("a vendor-renewed subscription", () => {
  for (const [name, entry] of [
    ["on a vendor plan", row({ plan: "vendor", provider: "stripe" })],
    ["on a plan later switched to payment", row({ provider: "stripe" })],
    ["with no provider recorded", row({ provider: null })],
  ] as const) {
    it(`is left alone ${name}`, async () => {
      const w = world([entry]);
      w.at(days(END, 1));

      await expect(w.renew()).rejects.toThrow(code("invalid_request"));
      await expect(w.view()).resolves.toBeNull();
      await expect(w.sweep()).resolves.toStrictEqual({ due: 0, settled: 0 });
      expect(w.row).toStrictEqual(entry);
    });
  }

  it("takes the vendor's period and status as they come", async () => {
    const entry = row({ plan: "vendor", provider: "stripe" });
    const w = world([entry]);
    await w.apply({
      ...changed(entry, { periodEnd: NEXT_END, status: "past_due" }, "e1"),
      provider: "stripe",
    });

    expect(w.row.periodEnd).toStrictEqual(NEXT_END);
    expect(w.row.status).toBe("past_due");
  });
});

describe("the renewal view", () => {
  it("opens the action seven days before the end, and not before", async () => {
    const w = world();
    w.at(days(END, -8));

    expect((await w.view())?.canRenew).toBe(false);
    await expect(w.renew()).rejects.toThrow(code("invalid_request"));

    w.at(days(END, -7));

    expect((await w.view())?.canRenew).toBe(true);
  });

  it("shows the open payment again after a reload, until it is under review", async () => {
    const w = world();
    const { renewalId } = await w.renew();

    expect((await w.view())?.open?.next?.kind).toBe("instructions");

    await w.submit(renewalId);
    const view = await w.view();

    expect(view?.open?.status).toBe("review");
    expect(view?.open?.next).toBeNull();
    expect(view?.canRenew).toBe(false);
  });

  it("does not hand out an old checkout link", async () => {
    const w = world();
    w.behaviour.next = { kind: "redirect", url: "https://pay.example/1" };
    await w.renew();
    w.at(days(END, -2));

    expect((await w.view())?.open).toBeNull();

    await w.renew();

    expect(w.calls.create).toBe(2);
  });
});

describe(addInterval, () => {
  it("clamps to the last day of a shorter month", () => {
    const at = (value: string) => new Date(`${value}T10:00:00.000Z`);

    expect(addInterval(at("2027-01-31"), "monthly")).toStrictEqual(
      at("2027-02-28")
    );
    expect(addInterval(at("2026-12-15"), "monthly")).toStrictEqual(
      at("2027-01-15")
    );
    expect(addInterval(at("2028-02-29"), "yearly")).toStrictEqual(
      at("2029-02-28")
    );
  });
});

describe("definePlans with a price", () => {
  const plan = (over: object) => () =>
    definePlans([
      { id: "free", name: "Free" },
      { id: "pro", name: "Pro", ...over },
    ]);
  const price = { monthly: { amount: 100, currency: "BDT" } };

  it.each([
    ["a vendor price too", { price, providerIds: { stripe: {} } }, /twice/u],
    ["no price", { providerIds: { x: {} } }, /needs a price/u],
  ])("refuses a payment renewal with %s", (_what, over, why) => {
    expect(plan({ ...over, renewal: "payment" })).toThrow(why);
  });

  it.each([0, -1, 9.5, 3_000_000_000, Number.NaN])(
    "refuses an amount of %d",
    (amount) => {
      expect(plan({ price: { monthly: { amount, currency: "BDT" } } })).toThrow(
        /positive whole number/u
      );
    }
  );

  it("refuses a currency that is no ISO code", () => {
    expect(
      plan({ price: { monthly: { amount: 1, currency: "bdt" } } })
    ).toThrow(/ISO 4217/u);
  });

  it("keeps one free default beside a priced plan", () => {
    expect(
      plan({ price, renewal: "payment" })().map((p) => p.isDefault)
    ).toStrictEqual([true, false]);
  });

  it("knows which registered providers leave the renewal to a payment", () => {
    const provider = (name: string, renewsByPayment?: boolean) =>
      ({ name, renewsByPayment }) as SubscriptionProvider;
    const registry = defineSubscription({
      providers: [provider("a", true), provider("b")],
    });

    expect(
      registry.create({ SUBSCRIPTION_PROVIDER: "a" }).renewsByPayment
    ).toBe(true);
    expect(
      registry.create({ SUBSCRIPTION_PROVIDER: "b" }).renewsByPayment
    ).toBe(false);
  });
});
