// Tests for the `subscription.event` consumer: the scope it reads its store out of, the
// date revival a queue message needs, and the replay guarantee the whole design rests on.

import { describe, expect, it } from "vitest";
import { noRenewals } from "../renewal.fake";
import type {
  BillableSubject,
  Subscription,
  SubscriptionInput,
} from "../provider";
import { setSubscriptionStoreResolver } from "../store";
import type {
  SubscriptionEventRecord,
  SubscriptionStore,
  SubscriptionPatch,
} from "../subscription";
import { subscriptionEventJob } from "./event";
import { handleSubscriptionEvent, reviveEvent } from "./event-handler";
import type { SubscriptionEventPayload } from "./event-handler";

const SUBJECT: BillableSubject = {
  customerType: "user",
  referenceId: "user_1",
};

// Stands in for the AsyncLocalStorage `apps/api/src/subscription-store.ts` registers. The core
// holds a resolver, not a scope, so a test supplies its own reader and needs no
// `node:async_hooks`.
let scoped: SubscriptionStore | undefined;
setSubscriptionStoreResolver(() => scoped);

async function withSubscriptionStore<T>(
  store: SubscriptionStore,
  body: () => Promise<T>
): Promise<T> {
  scoped = store;
  try {
    return await body();
  } finally {
    scoped = undefined;
  }
}

function fakeStore() {
  const rows: Subscription[] = [];
  const events = new Set<string>();
  const calls = { record: 0, upsert: 0 };

  const store: SubscriptionStore = {
    ...noRenewals,
    transaction(body) {
      return body(store);
    },
    latestSubscription(subject) {
      const matching = rows.filter(
        (row) =>
          row.referenceId === subject.referenceId &&
          row.customerType === subject.customerType
      );
      return Promise.resolve(matching.at(-1));
    },
    markEventProcessed() {
      return Promise.resolve();
    },
    pastDueSince() {
      return Promise.resolve([]);
    },
    recipientFor() {
      return Promise.resolve({
        email: "subscription@example.com",
        name: "Ada",
      });
    },
    patchSubscription(id: string, patch: SubscriptionPatch) {
      const at = rows.findIndex((row) => row.id === id);
      if (at !== -1) {
        rows[at] = { ...(rows[at] as Subscription), ...patch };
      }
      return Promise.resolve();
    },
    recordEvent(record: SubscriptionEventRecord) {
      calls.record += 1;
      const key = `${record.provider}:${record.providerEventId}`;
      if (events.has(key)) {
        return Promise.resolve(false);
      }
      events.add(key);
      return Promise.resolve(true);
    },
    upsertSubscription(subject: BillableSubject, input: SubscriptionInput) {
      calls.upsert += 1;
      const existing = rows.find(
        (row) => row.providerSubscriptionId === input.providerSubscriptionId
      );
      const row: Subscription = {
        ...(existing ?? {
          createdAt: new Date(),
          customerType: subject.customerType,
          id: `sub_${String(rows.length + 1)}`,
          referenceId: subject.referenceId,
        }),
        ...input,
        updatedAt: new Date(),
      } as Subscription;
      if (existing) {
        rows[rows.indexOf(existing)] = row;
      } else {
        rows.push(row);
      }
      return Promise.resolve(row);
    },
  };

  return { calls, rows, store };
}

function payload(overrides: Partial<SubscriptionEventPayload> = {}) {
  return {
    occurredAt: "2026-09-08T12:00:00.000Z",
    provider: "console",
    providerEventId: "evt_1",
    subject: SUBJECT,
    subscription: {
      plan: "pro",
      providerCustomerId: "cus_1",
      providerSubscriptionId: "psub_1",
      status: "active" as const,
      trialEnd: "2026-09-22T00:00:00.000Z",
    },
    type: "subscription.changed",
    ...overrides,
  } satisfies SubscriptionEventPayload;
}

describe(reviveEvent, () => {
  it("turns the ISO strings a queue message carries back into dates", () => {
    const event = reviveEvent(payload());

    expect.assert(event.occurredAt instanceof Date);
    expect(event.occurredAt.toISOString()).toBe("2026-09-08T12:00:00.000Z");
    expect.assert(event.subscription?.trialEnd instanceof Date);
    expect(event.subscription?.cancelAt).toBeNull();
  });

  it("defaults a missing occurredAt rather than minting an Invalid Date", () => {
    const event = reviveEvent(payload({ occurredAt: undefined }));

    expect(Number.isNaN(event.occurredAt.getTime())).toBe(false);
  });
});

describe(handleSubscriptionEvent, () => {
  it("refuses to run outside a store scope, and says what to wrap it in", async () => {
    await expect(() => handleSubscriptionEvent(payload())).rejects.toThrow(
      expect.objectContaining({
        message: expect.stringMatching(/No SubscriptionStore is in scope/),
      })
    );
  });

  it("writes the projection from a delivered event", async () => {
    const { rows, store } = fakeStore();

    const result = await withSubscriptionStore(store, () =>
      handleSubscriptionEvent(payload())
    );

    expect(result.applied).toBe(true);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.plan).toBe("pro");
    expect(rows[0]?.status).toBe("active");
  });

  it("is a no-op on a redelivered event", async () => {
    const { calls, rows, store } = fakeStore();

    const first = await withSubscriptionStore(store, () =>
      handleSubscriptionEvent(payload())
    );
    const second = await withSubscriptionStore(store, () =>
      handleSubscriptionEvent(payload({ subscription: undefined }))
    );

    expect(first.duplicate).toBe(false);
    expect(second.applied).toBe(false);
    expect(second.duplicate).toBe(true);
    // The row write sits inside the guarded body, so the second delivery never reached it.
    expect(calls.record).toBe(2);
    expect(calls.upsert).toBe(1);
    expect(rows).toHaveLength(1);
  });
});

describe(subscriptionEventJob, () => {
  it("registers under the name the routes enqueue", () => {
    expect(subscriptionEventJob().name).toBe("subscription.event");
    expect(subscriptionEventJob().durable).toBe(false);
  });

  it("runs the handler through the queue's Job shape", async () => {
    const { rows, store } = fakeStore();
    const job = subscriptionEventJob();

    await withSubscriptionStore(store, async () => {
      await job.run(await job.parse(payload()), {});
    });

    expect(rows).toHaveLength(1);
  });
});
