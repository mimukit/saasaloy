// Tests for the local provider: checkout, portal, change-plan, cancel and restore, plus
// the event each one mints and what `applyEvent` makes of it.
//
// Nothing is stubbed except the database. The `SubscriptionStore` is a fake because the
// port exists precisely so the core's rules can be tested without an ORM.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { noRenewals } from "../renewal.fake";
import { consoleSubscription } from "./console";
import {
  applyEvent,
  subscription,
  createSubscription,
  currentSubscription,
} from "../index";
import type {
  BillableSubject,
  SubscriptionEvent,
  SubscriptionStore,
  HostContext,
  Subscription,
  SubscriptionInput,
  SubscriptionPatch,
} from "../index";
import { defineSubscription } from "../define";
import { SubscriptionError } from "../provider";

// The barrel reads every installed provider, and a vendor's can import what only a Worker
// has. These tests register their own.
vi.mock(import("../providers.generated"), () => ({
  subscriptionProviders: [],
}));

const ENV = { SUBSCRIPTION_PROVIDER: "console" };
const HOST: HostContext = { auth: null, headers: new Headers() };
const SUBJECT: BillableSubject = { customerType: "user", referenceId: "u_1" };

/** The projection, in memory. Same rules as `apps/api/src/subscription-store.ts`, no SQL. */
function fakeStore(): SubscriptionStore & { rows: Subscription[] } {
  const events = new Set<string>();
  const rows: Subscription[] = [];

  const store: SubscriptionStore & { rows: Subscription[] } = {
    ...noRenewals,
    transaction(body) {
      return body(store);
    },
    latestSubscription(subject: BillableSubject) {
      return Promise.resolve(
        rows.findLast(
          (row) =>
            row.referenceId === subject.referenceId &&
            row.customerType === subject.customerType
        )
      );
    },
    pastDueSince() {
      return Promise.resolve([]);
    },
    recipientFor() {
      return Promise.resolve(undefined);
    },
    markEventProcessed() {
      return Promise.resolve();
    },
    patchSubscription(id: string, patch: SubscriptionPatch) {
      const row = rows.find((candidate) => candidate.id === id);
      if (row) {
        Object.assign(row, patch);
      }
      return Promise.resolve();
    },
    recordEvent(record) {
      const key = `${record.provider}:${record.providerEventId}`;
      if (events.has(key)) {
        return Promise.resolve(false);
      }
      events.add(key);
      return Promise.resolve(true);
    },
    rows,
    upsertSubscription(subject: BillableSubject, input: SubscriptionInput) {
      const existing = rows.find(
        (row) => row.providerSubscriptionId === input.providerSubscriptionId
      );
      if (existing) {
        Object.assign(existing, input, { updatedAt: new Date() });
        return Promise.resolve(existing);
      }
      const row: Subscription = {
        ...input,
        createdAt: new Date(),
        customerType: subject.customerType,
        id: `row_${rows.length + 1}`,
        referenceId: subject.referenceId,
        updatedAt: new Date(),
      };
      rows.push(row);
      return Promise.resolve(row);
    },
  };
  return store;
}

/** What `apps/api/src/routes/subscription.ts` does with a `CheckoutResult.event`. */
async function deliver(
  store: SubscriptionStore,
  event: SubscriptionEvent | undefined
): Promise<void> {
  if (event) {
    await applyEvent(store, event);
  }
}

describe("the console provider and renewal", () => {
  it("leaves the renewal to the payment capability, because it charges nothing", () => {
    const { create } = defineSubscription({
      providers: [consoleSubscription()],
    });

    expect(create(ENV).renewsByPayment).toBe(true);
  });
});

describe("subscription-console", () => {
  let store: ReturnType<typeof fakeStore>;

  beforeEach(() => {
    store = fakeStore();
    // Register the provider the way its `subscription.providers` row does at install, so the
    // selection under test is the real `SUBSCRIPTION_PROVIDER` lookup rather than a direct call.
    subscription.providers.length = 0;
    subscription.providers.push(consoleSubscription());
  });

  it("is selected by SUBSCRIPTION_PROVIDER=console", () => {
    expect(createSubscription(ENV).provider).toBe("console");
  });

  it("still refuses an unset SUBSCRIPTION_PROVIDER, with one provider installed", () => {
    expect(() => createSubscription({})).toThrow(
      /SUBSCRIPTION_PROVIDER is not set/u
    );
  });

  it("completes a checkout with no network and returns the success url", async () => {
    const client = createSubscription(ENV);
    const result = await client.createCheckout(HOST, {
      cancelUrl: "https://app.test/cancel",
      interval: "monthly",
      planId: "pro",
      subject: SUBJECT,
      successUrl: "https://app.test/done",
    });

    expect(result.url).toBe("https://app.test/done");
    expect.assert(
      result.event,
      "a provider with no webhook has to mint the event itself"
    );

    await deliver(store, result.event);

    const live = await currentSubscription(store, SUBJECT);

    expect(live?.plan).toBe("pro");
    // `pro` carries trialDays, so the row opens in trial rather than active.
    expect(live?.status).toBe("trialing");
    expect(live?.providerSubscriptionId ?? "").toMatch(/^console_sub_/u);
    expect(live?.providerCustomerId ?? "").toMatch(/^console_cus_/u);
    expect(live?.billingInterval).toBe("month");
  });

  it("refuses a plan the project does not have", async () => {
    await expect(
      createSubscription(ENV).createCheckout(HOST, {
        cancelUrl: "https://app.test/cancel",
        interval: "monthly",
        planId: "enterprise",
        subject: SUBJECT,
        successUrl: "https://app.test/done",
      })
    ).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof SubscriptionError && error.code === "not_found"
      )
    );
  });

  it("sends the portal caller back where it came from", async () => {
    const { url } = await createSubscription(ENV).createPortal(HOST, {
      returnUrl: "https://app.test/subscription",
      subject: SUBJECT,
    });

    expect(url).toBe("https://app.test/subscription");
  });

  it("cancels the live row rather than a guess at it", async () => {
    const client = createSubscription(ENV);
    await deliver(
      store,
      (
        await client.createCheckout(HOST, {
          cancelUrl: "https://app.test/cancel",
          interval: "yearly",
          planId: "pro",
          subject: SUBJECT,
          successUrl: "https://app.test/done",
        })
      ).event
    );

    const current = await currentSubscription(store, SUBJECT);
    const result = await client.cancel(HOST, { current, subject: SUBJECT });
    await deliver(store, result?.event);

    const after = await currentSubscription(store, SUBJECT);

    expect(after?.cancelAtPeriodEnd).toBe(true);
    // The plan survives the cancel. This is the assertion the whole `current` field exists
    // for: without it the provider would have to invent a plan and write it over this one.
    expect(after?.plan).toBe("pro");
    expect(after?.billingInterval).toBe("year");
    expect(store.rows).toHaveLength(1);
  });

  it("restores a pending cancellation", async () => {
    const client = createSubscription(ENV);
    await deliver(
      store,
      (
        await client.createCheckout(HOST, {
          cancelUrl: "https://app.test/cancel",
          interval: "monthly",
          planId: "pro",
          subject: SUBJECT,
          successUrl: "https://app.test/done",
        })
      ).event
    );
    await deliver(
      store,
      (
        await client.cancel(HOST, {
          current: await currentSubscription(store, SUBJECT),
          subject: SUBJECT,
        })
      )?.event
    );
    await deliver(
      store,
      (
        await client.restore(HOST, {
          current: await currentSubscription(store, SUBJECT),
          subject: SUBJECT,
        })
      )?.event
    );

    const after = await currentSubscription(store, SUBJECT);

    expect(after?.cancelAtPeriodEnd).toBe(false);
    expect(after?.cancelAt).toBeNull();
  });

  it("refuses a cancel with no live subscription, as a not_found", async () => {
    await expect(
      createSubscription(ENV).cancel(HOST, { subject: SUBJECT })
    ).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof SubscriptionError &&
          error.code === "not_found" &&
          error.providerCode === "no_subscription"
      )
    );
  });

  it("moves a live subscription to another plan on the same row", async () => {
    const client = createSubscription(ENV);
    await deliver(
      store,
      (
        await client.createCheckout(HOST, {
          cancelUrl: "https://app.test/cancel",
          interval: "monthly",
          planId: "pro",
          subject: SUBJECT,
          successUrl: "https://app.test/done",
        })
      ).event
    );
    await deliver(
      store,
      (
        await client.changePlan(HOST, {
          cancelUrl: "https://app.test/cancel",
          interval: "yearly",
          planId: "pro",
          subject: SUBJECT,
          successUrl: "https://app.test/done",
        })
      ).event
    );

    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]?.billingInterval).toBe("year");
  });

  it("carries a running trial across a plan change instead of restarting it", async () => {
    const client = createSubscription(ENV);
    await deliver(
      store,
      (
        await client.createCheckout(HOST, {
          cancelUrl: "https://app.test/cancel",
          interval: "monthly",
          planId: "pro",
          subject: SUBJECT,
          successUrl: "https://app.test/done",
        })
      ).event
    );
    const bought = store.rows[0];

    expect(bought?.status).toBe("trialing");

    // The route reads the live row and hands it over, which is the only way a provider with
    // no database can know a trial is running. Stripe carries `trial_end` across an upgrade;
    // restarting it here would hand every plan change another free fortnight.
    await deliver(
      store,
      (
        await client.changePlan(HOST, {
          cancelUrl: "https://app.test/cancel",
          current: bought,
          interval: "yearly",
          planId: "pro",
          subject: SUBJECT,
          successUrl: "https://app.test/done",
        })
      ).event
    );

    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]?.status).toBe("trialing");
    expect(store.rows[0]?.trialEnd).toStrictEqual(bought?.trialEnd);
    expect(store.rows[0]?.trialStart).toStrictEqual(bought?.trialStart);
  });

  it("lists no invoices, because it has no vendor to list them from", async () => {
    await expect(
      createSubscription(ENV).listInvoices(HOST, { subject: SUBJECT })
    ).resolves.toStrictEqual([]);
  });

  it("rejects a seat count below one, as a normalized SubscriptionError", async () => {
    await expect(
      createSubscription(ENV).setQuantity(HOST, { seats: 0, subject: SUBJECT })
    ).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof SubscriptionError &&
          error.code === "invalid_request" &&
          error.providerCode === "invalid_seats"
      )
    );
  });

  it("applies a redelivered event exactly once", async () => {
    const result = await createSubscription(ENV).createCheckout(HOST, {
      cancelUrl: "https://app.test/cancel",
      interval: "monthly",
      planId: "pro",
      subject: SUBJECT,
      successUrl: "https://app.test/done",
    });

    const first = await applyEvent(store, result.event as SubscriptionEvent);
    const second = await applyEvent(store, result.event as SubscriptionEvent);

    expect(first.applied).toBe(true);
    expect(second.applied).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(store.rows).toHaveLength(1);
  });
});
