import type { Db } from "@repo/db/client";
import { payments } from "@repo/db/schema/payment";
import {
  subscriptionRenewals,
  subscriptions,
} from "@repo/db/schema/subscription";
import { seedId } from "@repo/db/seed/id";
import { testDatabase } from "@repo/db/testing";
import { applyEvent } from "@repo/subscription";
import type { RenewalPolicy, SubscriptionEvent } from "@repo/subscription";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createSubscriptionStore } from "./subscription-store";

// A renewal payment over real Postgres: the queries, the partial unique index and the period
// `applyEvent` writes. The rules themselves are the core's.
//
// The test names its own plan and provider, so it passes whatever `plans.ts` holds, and it
// writes the payment row itself, so it needs no account set up in `payment-manual`.
//
// In the saasaloy repo this file is named `.vitest.ts`, so `pnpm test:modules`, which runs
// `node --test` over `*.test.ts`, does not collect it. The descriptor renames it.

const database = testDatabase();

const MEMBER = seedId("users", "member");
const END = new Date("2026-10-01T00:00:00.000Z");
const POLICY: RenewalPolicy = {
  plans: [
    {
      features: {},
      id: "renewal-test",
      isDefault: false,
      limits: {},
      name: "Renewal test",
      price: { monthly: { amount: 49_900, currency: "BDT" } },
      providerIds: {},
      renewal: "payment",
    },
  ],
  providers: ["console"],
};

function store() {
  return createSubscriptionStore(database.db as unknown as Db);
}

async function subscription(provider: string | null = "console") {
  const id = crypto.randomUUID();
  await database.db.insert(subscriptions).values({
    billingInterval: "month",
    id,
    periodEnd: END,
    plan: "renewal-test",
    provider,
    providerCustomerId: `cus_${id}`,
    providerSubscriptionId: `sub_${id}`,
    referenceId: MEMBER,
    status: "active",
  });
  return id;
}

const quote = (subscriptionId: string) => ({
  amount: 49_900,
  currency: "BDT",
  dueAt: END,
  interval: "monthly" as const,
  method: "bkash",
  plan: "renewal-test",
  subscriptionId,
});

async function payment(referenceId: string, status: string) {
  const id = crypto.randomUUID();
  await database.db.insert(payments).values({
    amount: 49_900,
    currency: "BDT",
    id,
    method: "bkash",
    provider: "manual",
    referenceId,
    referenceType: "subscription",
    settledAt: status === "successful" ? END : null,
    status,
  });
  return id;
}

function paid(renewalId: string, paymentId: string): SubscriptionEvent {
  return {
    occurredAt: END,
    provider: "payment",
    providerEventId: paymentId,
    renewal: { id: renewalId },
    subject: { customerType: "user", referenceId: MEMBER },
    type: "payment.succeeded",
  };
}

async function periodEndOf(id: string) {
  const [row] = await database.db
    .select({ periodEnd: subscriptions.periodEnd })
    .from(subscriptions)
    .where(eq(subscriptions.id, id));
  return row?.periodEnd?.toISOString();
}

describe("a renewal over the Postgres store", () => {
  it("allows one open renewal for a subscription", async () => {
    const id = await subscription();
    const first = await store().insertRenewal(quote(id));

    expect(first).toMatchObject({ status: "open" });
    await expect(store().insertRenewal(quote(id))).resolves.toBeUndefined();

    await store().updateRenewal(first?.id ?? "", ["open"], {
      status: "closed",
    });

    await expect(store().insertRenewal(quote(id))).resolves.toMatchObject({
      status: "open",
    });
  });

  it("extends the period once for one successful payment", async () => {
    const id = await subscription();
    const renewal = await store().insertRenewal(quote(id));
    const renewalId = renewal?.id ?? "";
    const paymentId = await payment(renewalId, "successful");

    const event = paid(renewalId, paymentId);

    await expect(
      applyEvent(store(), event, END, POLICY)
    ).resolves.toMatchObject({ applied: true });
    await expect(
      applyEvent(store(), event, END, POLICY)
    ).resolves.toMatchObject({ duplicate: true });

    await expect(periodEndOf(id)).resolves.toBe("2026-11-01T00:00:00.000Z");

    const [row] = await database.db
      .select()
      .from(subscriptionRenewals)
      .where(eq(subscriptionRenewals.id, renewalId));

    expect(row).toMatchObject({ paymentId, status: "applied" });
  });

  it("lists a paid renewal for the job until it is applied", async () => {
    const id = await subscription();
    const renewal = await store().insertRenewal(quote(id));
    const renewalId = renewal?.id ?? "";
    const paymentId = await payment(renewalId, "successful");

    await expect(store().unsettledRenewals()).resolves.toMatchObject([
      { payment: { id: paymentId }, renewalId },
    ]);

    await applyEvent(store(), paid(renewalId, paymentId), END, POLICY);

    await expect(store().unsettledRenewals()).resolves.toStrictEqual([]);
  });

  it("extends nothing for a payment that is not successful", async () => {
    const id = await subscription();
    const renewal = await store().insertRenewal(quote(id));
    const renewalId = renewal?.id ?? "";
    const paymentId = await payment(renewalId, "submitted");

    await expect(
      applyEvent(store(), paid(renewalId, paymentId), END, POLICY)
    ).rejects.toThrow(/not a successful payment/u);
    await expect(periodEndOf(id)).resolves.toBe(END.toISOString());
  });

  it("finds only the due rows of a provider that leaves the renewal to a payment", async () => {
    const due = await subscription();
    await subscription("stripe");
    await subscription(null);

    const rows = await store().renewalsDue(END, ["renewal-test"], ["console"]);

    expect(rows.map((row) => row.id)).toStrictEqual([due]);
    await expect(
      store().renewalsDue(
        new Date(END.getTime() - 1),
        ["renewal-test"],
        ["console"]
      )
    ).resolves.toStrictEqual([]);
  });
});
