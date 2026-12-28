// Tests for the vendor-blind half of packages/payment: provider selection from a comma
// list, the status machine and its conditional writes, the refund bound, error
// normalization, the listeners, and the returnUrl origin check.
//
// The database is the one fake. `memoryStore` keeps the rules
// `apps/api/src/payment-store.ts` gets from SQL: a conditional update on status, the
// partial unique index on `(provider, transaction_id_normalized)`, and the refund bound
// as one conditional write.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkReturnUrl, definePayment, isReviewable } from "./define";
import { PaymentError } from "./provider";
import type {
  CreateResult,
  Payment,
  PaymentChange,
  PaymentEnv,
  PaymentListener,
  PaymentProvider,
  PaymentStatus,
} from "./provider";
import { setPaymentStoreResolver } from "./store";
import type { PaymentEventRecord, PaymentRefund, PaymentStore } from "./store";

interface MemoryStore extends PaymentStore {
  rows: Map<string, Payment>;
  events: PaymentEventRecord[];
  refunds: PaymentRefund[];
}

function memoryStore(): MemoryStore {
  const rows = new Map<string, Payment>();
  const events: PaymentEventRecord[] = [];
  const refunds: PaymentRefund[] = [];

  const claimed = (name: string, normalized: string, except: string) =>
    [...rows.values()].some(
      (row) =>
        row.id !== except &&
        row.provider === name &&
        row.transactionIdNormalized === normalized &&
        row.status !== "failed" &&
        row.status !== "cancelled"
    );

  const store: MemoryStore = {
    transaction(body) {
      return body(store);
    },
    appendEvent(record) {
      events.push(record);
      return Promise.resolve();
    },
    events,
    findPayment(id) {
      const row = rows.get(id);
      return Promise.resolve(row ? { ...row } : undefined);
    },
    insertPayment(row) {
      const now = new Date();
      const payment: Payment = {
        ...row,
        claimedAmount: null,
        createdAt: now,
        providerData: null,
        refundedAmount: 0,
        senderAccount: null,
        settledAmount: null,
        status: "pending",
        submittedAt: null,
        settledAt: null,
        transactionId: null,
        transactionIdNormalized: null,
        updatedAt: now,
      };
      rows.set(row.id, payment);
      return Promise.resolve({ ...payment });
    },
    insertRefund(record) {
      const refund = {
        ...record,
        createdAt: new Date(),
        id: `r_${refunds.length}`,
      };
      refunds.push(refund);
      return Promise.resolve(refund);
    },
    refunds,
    releaseRefund(id, amount) {
      const row = rows.get(id);
      if (row) {
        row.refundedAmount -= amount;
      }
      return Promise.resolve();
    },
    reserveRefund(id, amount) {
      const row = rows.get(id);
      if (
        !row ||
        row.status !== "successful" ||
        row.refundedAmount + amount > row.amount
      ) {
        return Promise.resolve(undefined);
      }
      row.refundedAmount += amount;
      return Promise.resolve({ ...row });
    },
    rows,
    transition(id, from, to, patch) {
      const row = rows.get(id);
      if (!row || !from.includes(row.status)) {
        return Promise.resolve(undefined);
      }
      const next = { ...row, ...patch, status: to };
      if (
        next.transactionIdNormalized &&
        to !== "failed" &&
        to !== "cancelled" &&
        claimed(next.provider, next.transactionIdNormalized, id)
      ) {
        return Promise.reject(
          new PaymentError("duplicate_transaction", "already claimed")
        );
      }
      rows.set(id, next);
      return Promise.resolve({ ...next });
    },
    updatePayment(id, patch) {
      const row = rows.get(id);
      if (!row) {
        return Promise.resolve(undefined);
      }
      Object.assign(row, patch);
      return Promise.resolve({ ...row });
    },
  };
  return store;
}

/** A provider that answers every method; a test overrides the ones it cares about. */
function provider(
  name: string,
  methods: Record<string, boolean>,
  overrides: Partial<PaymentProvider> = {}
): PaymentProvider {
  return {
    create: () =>
      Promise.resolve({
        instructions: {
          account: { label: "bKash personal", number: "01700000000" },
          fields: [{ id: "transactionId", label: "Transaction ID" }],
        },
        kind: "instructions",
      }),
    methods: () =>
      Object.entries(methods).map(([id, available]) => ({
        available,
        id,
        label: id,
      })),
    name,
    refund: () => Promise.resolve({ providerRefundId: null }),
    submit: (_env, _payment, input) =>
      Promise.resolve({
        claimedAmount: input.amount ?? null,
        senderAccount: input.senderAccount ?? null,
        transactionId: input.transactionId ?? "",
        transactionIdNormalized: (input.transactionId ?? "")
          .trim()
          .toUpperCase(),
      }),
    ...overrides,
  };
}

const order = (method = "bkash") => ({
  amount: 125_000,
  currency: "bdt",
  method,
  referenceId: "o_1",
  referenceType: "order",
  userId: "u_1",
});

let store: MemoryStore;

beforeEach(() => {
  store = memoryStore();
  setPaymentStoreResolver(() => store);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("provider selection", () => {
  const manual = provider("manual", { bkash: true, card: false });
  const gateway = provider("gateway", { bkash: true, card: true });
  const registry = definePayment({
    listeners: [],
    providers: [manual, gateway],
  });

  it("throws at construction when PAYMENT_PROVIDER is unset or empty", () => {
    expect(() => registry.create({})).toThrow(/PAYMENT_PROVIDER is not set/);
    expect(() => registry.create({ PAYMENT_PROVIDER: " , " })).toThrow(
      /PAYMENT_PROVIDER is not set/
    );
  });

  it("throws at construction when a listed name is not registered", () => {
    expect(() =>
      registry.create({ PAYMENT_PROVIDER: "manual,stripe" })
    ).toThrow(/names "stripe", which is not registered/);
  });

  it("picks the first listed provider that has the method available, and stores it", async () => {
    const client = registry.create({ PAYMENT_PROVIDER: "manual, gateway" });

    expect(client.providers).toStrictEqual(["manual", "gateway"]);

    const bkash = await client.create(order("bkash"));

    expect(bkash.payment.provider).toBe("manual");

    // `manual` knows `card` but has it switched off, so `gateway` takes it.
    const card = await client.create(order("card"));

    expect(card.payment.provider).toBe("gateway");
    expect(store.rows.get(card.payment.id)?.provider).toBe("gateway");
  });

  it("follows the list order, not the registration order", async () => {
    const client = registry.create({ PAYMENT_PROVIDER: "gateway,manual" });
    const { payment } = await client.create(order("bkash"));

    expect(payment.provider).toBe("gateway");
  });

  it("answers method_unavailable when no listed provider takes the method", async () => {
    const client = registry.create({ PAYMENT_PROVIDER: "manual" });

    await expect(client.create(order("card"))).rejects.toThrow(
      expect.objectContaining({
        code: "method_unavailable",
      })
    );
    expect(store.rows.size).toBe(0);
  });

  it("sends every later call to the stored provider", async () => {
    let submittedTo = "";
    const first = provider(
      "first",
      { bkash: true },
      {
        submit: (_e, _p, input) => {
          submittedTo = "first";
          return Promise.resolve({
            transactionId: input.transactionId ?? "",
            transactionIdNormalized: "X1",
          });
        },
      }
    );
    const second = provider(
      "second",
      { bkash: true },
      {
        submit: () => {
          submittedTo = "second";
          return Promise.resolve({
            transactionId: "",
            transactionIdNormalized: "X2",
          });
        },
      }
    );
    const reg = definePayment({ listeners: [], providers: [first, second] });
    const { payment } = await reg
      .create({ PAYMENT_PROVIDER: "first,second" })
      .create(order());

    // The list order flips, and the payment still goes to the provider that took it.
    await reg
      .create({ PAYMENT_PROVIDER: "second,first" })
      .submit(payment.id, { transactionId: "x1" });

    expect(submittedTo).toBe("first");
  });

  it("keeps a manual provider's instructions on the row for the staff queue", async () => {
    const client = registry.create({ PAYMENT_PROVIDER: "manual" });
    const { next, payment } = await client.create(order());

    expect(next.kind).toBe("instructions");
    expect(
      (payment.providerData?.instructions as { account: unknown } | undefined)
        ?.account
    ).toStrictEqual({ label: "bKash personal", number: "01700000000" });
  });
});

describe("the status machine", () => {
  const manual = provider("manual", { bkash: true });
  const env: PaymentEnv = { PAYMENT_PROVIDER: "manual" };
  const client = () =>
    definePayment({ listeners: [], providers: [manual] }).create(env);

  const submitted = async (transactionId = "8n7a6d5e4f") => {
    const { payment } = await client().create(order());
    return client().submit(payment.id, {
      amount: 125_000,
      senderAccount: "01811111111",
      transactionId,
    });
  };

  it("records an event for the creation and for every status change", async () => {
    const payment = await submitted();
    await client().confirm(payment.id, { actorUserId: "staff_1" });

    expect(
      store.events.map((e) => [e.fromStatus, e.toStatus, e.actorUserId])
    ).toStrictEqual([
      [null, "pending", null],
      ["pending", "submitted", null],
      ["submitted", "successful", "staff_1"],
    ]);

    const row = store.rows.get(payment.id);

    expect(row?.status).toBe("successful");
    expect(row?.settledAmount).toBe(125_000);
    expect(row?.claimedAmount).toBe(125_000);
  });

  it("gives two racing confirms one success and one conflict", async () => {
    const payment = await submitted();
    const results = await Promise.allSettled([
      client().confirm(payment.id, { actorUserId: "staff_1" }),
      client().confirm(payment.id, { actorUserId: "staff_2" }),
    ]);
    const won = results.filter((r) => r.status === "fulfilled");
    const lost = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected"
    );

    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);

    const reason: unknown = lost[0]?.reason;

    expect.assert(reason instanceof PaymentError);
    expect(reason.code).toBe("conflict");
    // One history row for the one write that landed.
    expect(
      store.events.filter((e) => e.toStatus === "successful")
    ).toHaveLength(1);
  });

  it("refuses to confirm a payment that is not submitted", async () => {
    const { payment } = await client().create(order());

    await expect(client().confirm(payment.id)).rejects.toThrow(
      expect.objectContaining({ code: "conflict" })
    );
  });

  it("answers duplicate_transaction while the transaction id is live, and frees it on reject", async () => {
    const first = await submitted("8N7A6D5E4F");
    const { payment: second } = await client().create(order());

    // Normalization makes the lower-case copy the same claim.
    await expect(
      client().submit(second.id, { transactionId: "8n7a6d5e4f " })
    ).rejects.toThrow(
      expect.objectContaining({ code: "duplicate_transaction" })
    );
    expect(store.rows.get(second.id)?.status).toBe("pending");

    await client().reject(first.id, {
      actorUserId: "staff_1",
      note: "Not on our statement.",
      reason: "not_found",
    });
    const event = store.events.at(-1);

    expect(event?.reason).toBe("not_found");
    expect(event?.note).toBe("Not on our statement.");

    const resubmitted = await client().submit(second.id, {
      transactionId: "8n7a6d5e4f",
    });

    expect(resubmitted.status).toBe("submitted");
  });

  it("requires a known reject reason", async () => {
    const payment = await submitted();

    await expect(
      client().reject(payment.id, { reason: "because" as "other" })
    ).rejects.toThrow(expect.objectContaining({ code: "invalid_request" }));
  });

  it("answers invalid_request for submit on a provider without submit", async () => {
    const { submit: _drop, ...rest } = provider("gateway", { card: true });
    const gateway: PaymentProvider = {
      ...rest,
      create: () =>
        Promise.resolve({ kind: "redirect", url: "https://pay.test/x" }),
    };
    const c = definePayment({ listeners: [], providers: [gateway] }).create({
      PAYMENT_PROVIDER: "gateway",
    });
    const { payment } = await c.create(order("card"));

    await expect(c.submit(payment.id, { transactionId: "x" })).rejects.toThrow(
      expect.objectContaining({
        code: "invalid_request",
      })
    );
  });

  it("answers not_found for an unknown payment id", async () => {
    await expect(client().confirm("nope")).rejects.toThrow(
      expect.objectContaining({ code: "not_found" })
    );
  });
});

describe("a method with no submit fields (cash on delivery)", () => {
  // `cod` answers instructions with no fields, so nobody submits it: staff confirm it
  // from `pending` when the cash arrives, or reject it when the delivery fails.
  const manual = provider(
    "manual",
    { bkash: true, cod: true },
    {
      create: (_env, input) =>
        Promise.resolve({
          instructions:
            input.payment.method === "cod"
              ? { fields: [], note: "Pay the courier in cash." }
              : {
                  account: { label: "bKash personal", number: "01700000000" },
                  fields: [{ id: "transactionId", label: "Transaction ID" }],
                },
          kind: "instructions",
        }),
    }
  );
  const env: PaymentEnv = { PAYMENT_PROVIDER: "manual" };
  const client = () =>
    definePayment({ listeners: [], providers: [manual] }).create(env);

  it("confirms a pending cod payment as successful, with one event", async () => {
    const { payment } = await client().create(order("cod"));

    const confirmed = await client().confirm(payment.id, {
      actorUserId: "staff_1",
      note: "Courier remitted.",
    });

    expect(confirmed.status).toBe("successful");
    expect(confirmed.settledAmount).toBe(125_000);
    expect.assert(confirmed.settledAt instanceof Date);
    expect(
      store.events.map((e) => [e.fromStatus, e.toStatus, e.actorUserId])
    ).toStrictEqual([
      [null, "pending", null],
      ["pending", "successful", "staff_1"],
    ]);
  });

  it("still refuses to confirm a pending bkash payment", async () => {
    const { payment } = await client().create(order("bkash"));

    await expect(client().confirm(payment.id)).rejects.toThrow(
      expect.objectContaining({ code: "conflict" })
    );
    expect(store.rows.get(payment.id)?.status).toBe("pending");
  });

  it("refuses to confirm a pending payment whose provider gave no instructions", async () => {
    const gateway = provider(
      "gateway",
      { card: true },
      {
        create: () =>
          Promise.resolve({ kind: "redirect", url: "https://pay.test/x" }),
      }
    );
    const c = definePayment({ listeners: [], providers: [gateway] }).create({
      PAYMENT_PROVIDER: "gateway",
    });
    const { payment } = await c.create(order("card"));

    await expect(c.confirm(payment.id)).rejects.toThrow(
      expect.objectContaining({ code: "conflict" })
    );
  });

  it("rejects a pending cod payment with delivery_refused as failed", async () => {
    const { payment } = await client().create(order("cod"));

    const rejected = await client().reject(payment.id, {
      actorUserId: "staff_1",
      reason: "delivery_refused",
    });

    expect(rejected.status).toBe("failed");
    expect(store.events.at(-1)?.reason).toBe("delivery_refused");
    expect(store.events.at(-1)?.fromStatus).toBe("pending");
  });

  it("rejects a pending cod payment with delivery_failed as failed", async () => {
    const { payment } = await client().create(order("cod"));

    const rejected = await client().reject(payment.id, {
      reason: "delivery_failed",
    });

    expect(rejected.status).toBe("failed");
  });

  it("still refuses to reject a pending bkash payment", async () => {
    const { payment } = await client().create(order("bkash"));

    await expect(
      client().reject(payment.id, { reason: "delivery_refused" })
    ).rejects.toThrow(expect.objectContaining({ code: "conflict" }));
  });

  it("gives two racing confirms on a cod payment one success and one conflict", async () => {
    const { payment } = await client().create(order("cod"));
    const results = await Promise.allSettled([
      client().confirm(payment.id),
      client().confirm(payment.id),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  });
});

describe("refunds", () => {
  const manual = provider("manual", { bkash: true });
  const client = () =>
    definePayment({ listeners: [], providers: [manual] }).create({
      PAYMENT_PROVIDER: "manual",
    });

  const successful = async () => {
    const { payment } = await client().create(order());
    await client().submit(payment.id, { transactionId: `t-${payment.id}` });
    return client().confirm(payment.id);
  };

  it("refuses a refund on a payment that is not successful", async () => {
    const { payment } = await client().create(order());

    await expect(client().refund(payment.id, { amount: 100 })).rejects.toThrow(
      expect.objectContaining({
        code: "invalid_request",
      })
    );
  });

  it("keeps the sum of refunds at or below the amount", async () => {
    const payment = await successful();
    await client().refund(payment.id, { amount: 100_000 });

    await expect(
      client().refund(payment.id, { amount: 25_001 })
    ).rejects.toThrow(
      expect.objectContaining({
        code: "invalid_request",
      })
    );

    const { payment: after } = await client().refund(payment.id, {
      amount: 25_000,
    });

    expect(after.refundedAmount).toBe(125_000);
    expect(after.status).toBe("successful");
    expect(store.refunds).toHaveLength(2);
  });

  it("stamps settledAt on success, and a refund leaves it alone", async () => {
    const payment = await successful();
    const settledAt = store.rows.get(payment.id)?.settledAt;

    expect.assert(settledAt instanceof Date);

    const { payment: after } = await client().refund(payment.id, {
      amount: 100,
    });

    expect(after.settledAt).toBe(settledAt);
  });

  it("releases the reservation when the provider refuses the refund", async () => {
    const refusing = provider(
      "manual",
      { bkash: true },
      {
        refund: () => Promise.reject(new Error("socket hang up")),
      }
    );
    const payment = await successful();
    const c = definePayment({ listeners: [], providers: [refusing] }).create({
      PAYMENT_PROVIDER: "manual",
    });

    await expect(c.refund(payment.id, { amount: 1000 })).rejects.toThrow(
      expect.objectContaining({
        code: "provider_error",
      })
    );
    expect(store.rows.get(payment.id)?.refundedAmount).toBe(0);
    expect(store.refunds).toHaveLength(0);
  });

  it("refuses an amount that is not a positive whole number", async () => {
    const payment = await successful();

    await expect(client().refund(payment.id, { amount: 1.5 })).rejects.toThrow(
      expect.objectContaining({
        code: "invalid_request",
      })
    );
  });
});

describe("error normalization", () => {
  it("wraps a raw provider throw as provider_error, not retryable, cause kept", async () => {
    const cause = new TypeError("fetch failed");
    const broken = provider(
      "broken",
      { card: true },
      {
        create: () => Promise.reject(cause),
      }
    );
    const c = definePayment({ listeners: [], providers: [broken] }).create({
      PAYMENT_PROVIDER: "broken",
    });
    const thrown = await c
      .create(order("card"))
      .catch((error: unknown) => error);

    expect.assert(thrown instanceof PaymentError);
    expect(thrown.code).toBe("provider_error");
    expect(thrown.retryable).toBe(false);
    expect(thrown.cause).toBe(cause);
  });

  it("re-throws a provider's own PaymentError untouched", async () => {
    const own = new PaymentError("declined", "card declined", {
      providerCode: "do_not_honor",
    });
    const declining = provider(
      "declining",
      { card: true },
      {
        create: () => Promise.reject(own),
      }
    );
    const c = definePayment({ listeners: [], providers: [declining] }).create({
      PAYMENT_PROVIDER: "declining",
    });

    await expect(c.create(order("card"))).rejects.toThrow(
      expect.toSatisfy((error) => error === own)
    );
  });

  it("closes the row as failed when the provider's create throws", async () => {
    const broken = provider(
      "broken",
      { card: true },
      {
        create: () => Promise.reject(new Error("down")),
      }
    );
    const c = definePayment({ listeners: [], providers: [broken] }).create({
      PAYMENT_PROVIDER: "broken",
    });

    await expect(c.create(order("card"))).rejects.toThrow(PaymentError);

    const [row] = [...store.rows.values()];

    expect(row?.status).toBe("failed");
  });
});

describe("an outcome at create", () => {
  const settling = (
    result: CreateResult | (() => Promise<CreateResult>),
    listeners: PaymentListener[] = []
  ) =>
    definePayment({
      listeners,
      providers: [
        provider(
          "wallet",
          { wallet: true },
          {
            create: () =>
              typeof result === "function" ? result() : Promise.resolve(result),
          }
        ),
      ],
    }).create({ PAYMENT_PROVIDER: "wallet" });
  const moves = () => store.events.map((e) => [e.fromStatus, e.toStatus]);
  const onlyRow = () => {
    expect(store.rows.size).toBe(1);

    return [...store.rows.values()][0] as Payment;
  };

  it("settles at once on the payment's amount, with both events and both listener calls", async () => {
    const seen: [PaymentStatus | null, PaymentStatus, PaymentStatus][] = [];
    const { next, payment } = await settling(
      {
        kind: "settled",
        outcome: { providerData: { ledger: "e1" }, status: "successful" },
        providerData: { source: "wallet" },
      },
      [
        (_env, { from, payment: row, to }) => {
          seen.push([from, to, row.status]);
          return Promise.resolve();
        },
      ]
    ).create(order("wallet"));

    expect(next).toStrictEqual({ kind: "settled" });
    expect(payment.status).toBe("successful");
    expect(payment.settledAmount).toBe(125_000);
    expect(payment.settledAt).toBeInstanceOf(Date);
    expect(payment.providerData).toStrictEqual({
      ledger: "e1",
      source: "wallet",
    });
    expect(onlyRow()).toStrictEqual(payment);
    expect(moves()).toStrictEqual([
      [null, "pending"],
      ["pending", "successful"],
    ]);
    expect(seen).toStrictEqual([
      [null, "pending", "pending"],
      ["pending", "successful", "successful"],
    ]);
  });

  it("writes the outcome's own settled amount and transaction id", async () => {
    const { payment } = await settling({
      kind: "settled",
      outcome: {
        settledAmount: 100_000,
        status: "successful",
        transactionId: "wal-1",
        transactionIdNormalized: "WAL-1",
      },
    }).create(order("wallet"));

    expect(payment.settledAmount).toBe(100_000);
    expect(payment.transactionId).toBe("wal-1");
    expect(payment.transactionIdNormalized).toBe("WAL-1");
  });

  it("applies an outcome beside any other next step", async () => {
    const { next, payment } = await settling({
      kind: "redirect",
      outcome: { status: "successful" },
      url: "https://pay.test/receipt",
    }).create(order("wallet"));

    expect(next).toStrictEqual({
      kind: "redirect",
      url: "https://pay.test/receipt",
    });
    expect(payment.status).toBe("successful");
  });

  it("moves the row to failed on a failed outcome, with nothing settled", async () => {
    const { next, payment } = await settling({
      kind: "settled",
      outcome: { status: "failed" },
    }).create(order("wallet"));

    expect(next).toStrictEqual({ kind: "settled" });
    expect(payment.status).toBe("failed");
    expect(payment.settledAmount).toBeNull();
    expect(payment.settledAt).toBeNull();
    expect(moves()).toStrictEqual([
      [null, "pending"],
      ["pending", "failed"],
    ]);
  });

  it("answers conflict when the row already left pending, and the first writer stands", async () => {
    const client = settling(() => {
      onlyRow().status = "cancelled";
      return Promise.resolve({
        kind: "settled",
        outcome: { status: "successful" },
      });
    });

    await expect(client.create(order("wallet"))).rejects.toMatchObject({
      code: "conflict",
      message: expect.stringMatching(/already "cancelled"/),
    });
    expect(onlyRow().status).toBe("cancelled");
    expect(onlyRow().settledAmount).toBeNull();
    expect(moves()).toStrictEqual([[null, "pending"]]);
  });

  it("stays settled when a listener throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {
      // The core logs the throw; the test asserts on the row.
    });
    const { payment } = await settling(
      { kind: "settled", outcome: { status: "successful" } },
      [() => Promise.reject(new Error("listener down"))]
    ).create(order("wallet"));

    expect(payment.status).toBe("successful");
    expect(onlyRow().status).toBe("successful");
    expect(store.events).toHaveLength(2);
  });

  it("settles two creates as two payments, and closes a repeat of one transaction id", async () => {
    const plain = settling({
      kind: "settled",
      outcome: { status: "successful" },
    });
    const first = await plain.create(order("wallet"));
    const second = await plain.create(order("wallet"));

    expect(first.payment.id).not.toBe(second.payment.id);

    const claiming = settling({
      kind: "settled",
      outcome: {
        status: "successful",
        transactionId: "WAL-1",
        transactionIdNormalized: "WAL-1",
      },
    });
    await claiming.create(order("wallet"));

    await expect(claiming.create(order("wallet"))).rejects.toMatchObject({
      code: "duplicate_transaction",
    });
    // Nobody can move the repeat again, so it must not wait in `pending`.
    expect([...store.rows.values()].map((row) => row.status)).toStrictEqual([
      "successful",
      "successful",
      "successful",
      "failed",
    ]);
    expect(store.events.at(-1)?.note).toBe("already claimed");
  });

  for (const settledAmount of [-1, 0, 10.5, Number.NaN, null, "125000"]) {
    it(`refuses a successful outcome that settles ${JSON.stringify(settledAmount)} (${typeof settledAmount})`, async () => {
      const client = settling({
        kind: "settled",
        outcome: {
          settledAmount: settledAmount as number,
          status: "successful",
        },
      });

      await expect(client.create(order("wallet"))).rejects.toMatchObject({
        code: "provider_error",
        message: expect.stringMatching(/settledAmount/),
      });
      expect(onlyRow().status).toBe("failed");
      expect(onlyRow().settledAmount).toBeNull();
    });
  }

  it("refuses the settled kind with no outcome, and closes the row", async () => {
    await expect(
      settling({ kind: "settled" }).create(order("wallet"))
    ).rejects.toMatchObject({
      code: "provider_error",
      message: expect.stringMatching(/no outcome/),
    });
    expect(onlyRow().status).toBe("failed");
  });

  it("leaves a payment pending when the provider returns no outcome", async () => {
    const { next, payment } = await settling({
      kind: "redirect",
      providerData: { session: "s1" },
      url: "https://pay.test/x",
    }).create(order("wallet"));

    expect(next).toStrictEqual({ kind: "redirect", url: "https://pay.test/x" });
    expect(payment.status).toBe("pending");
    expect(payment.settledAmount).toBeNull();
    expect(payment.settledAt).toBeNull();
    expect(payment.providerData).toStrictEqual({ session: "s1" });
    expect(moves()).toStrictEqual([[null, "pending"]]);
  });
});

describe("listeners", () => {
  it("awaits every listener in order with the change", async () => {
    const seen: string[] = [];
    const first: PaymentListener = async (_env, change) => {
      await Promise.resolve();
      seen.push(`first:${change.from ?? "none"}->${change.to}`);
    };
    const second: PaymentListener = (_env, change) => {
      seen.push(`second:${change.from ?? "none"}->${change.to}`);
    };
    const c = definePayment({
      listeners: [first, second],
      providers: [provider("manual", { bkash: true })],
    }).create({ PAYMENT_PROVIDER: "manual" });
    const { payment } = await c.create(order());
    await c.submit(payment.id, { transactionId: "abc" });

    expect(seen).toStrictEqual([
      "first:none->pending",
      "second:none->pending",
      "first:pending->submitted",
      "second:pending->submitted",
    ]);
  });

  it("logs a throwing listener with the payment id, and the call still succeeds", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {
      // Silenced: the assertion below reads the call.
    });
    const changes: PaymentChange[] = [];
    const c = definePayment({
      listeners: [
        () => {
          throw new Error("mailer down");
        },
        (_env, change) => {
          changes.push(change);
        },
      ],
      providers: [provider("manual", { bkash: true })],
    }).create({ PAYMENT_PROVIDER: "manual" });

    const { payment } = await c.create(order());
    const submitted = await c.submit(payment.id, { transactionId: "abc" });

    expect(submitted.status).toBe("submitted");
    expect(store.rows.get(payment.id)?.status).toBe("submitted");
    expect(errors).toHaveBeenCalledTimes(2);
    expect(String(errors.mock.calls[0]?.[0])).toMatch(new RegExp(payment.id));
    // The listener after the broken one still ran.
    expect(changes.map((change) => change.to)).toStrictEqual([
      "pending",
      "submitted",
    ]);
  });
});

describe(isReviewable, () => {
  const withFields = {
    instructions: {
      fields: [{ id: "transactionId", label: "Transaction ID" }],
    },
  };
  const noFields = { instructions: { fields: [] } };

  it("is true for a submitted payment", () => {
    expect(
      isReviewable({ providerData: withFields, status: "submitted" })
    ).toBe(true);
    expect(isReviewable({ providerData: null, status: "submitted" })).toBe(
      true
    );
  });

  it("is true for a pending payment with no submit fields", () => {
    expect(isReviewable({ providerData: noFields, status: "pending" })).toBe(
      true
    );
  });

  it("is false for a pending payment with submit fields", () => {
    expect(isReviewable({ providerData: withFields, status: "pending" })).toBe(
      false
    );
    expect(isReviewable({ providerData: null, status: "pending" })).toBe(false);
  });

  it("is false for a settled payment", () => {
    expect(isReviewable({ providerData: noFields, status: "successful" })).toBe(
      false
    );
    expect(isReviewable({ providerData: null, status: "failed" })).toBe(false);
  });
});

describe("returnUrl origin check", () => {
  it("accepts only http://localhost while PAYMENT_APP_URL is unset", () => {
    expect(checkReturnUrl({}, "http://localhost:3000/orders/1")).toBe(
      "http://localhost:3000/orders/1"
    );

    for (const url of [
      "https://localhost/orders/1",
      "http://evil.test/orders/1",
      "http://localhost.evil.test/",
    ]) {
      expect(() => checkReturnUrl({}, url)).toThrow(
        expect.objectContaining({ code: "invalid_request" })
      );
    }
  });

  it("accepts only PAYMENT_APP_URL's origin when it is set", () => {
    const env = { PAYMENT_APP_URL: "https://shop.example.com/account" };

    expect(checkReturnUrl(env, "https://shop.example.com/orders/1")).toBe(
      "https://shop.example.com/orders/1"
    );
    expect(() => checkReturnUrl(env, "http://localhost:3000/")).toThrow(
      expect.objectContaining({
        code: "invalid_request",
      })
    );
    expect(() =>
      checkReturnUrl(env, "https://shop.example.com.evil.test/")
    ).toThrow(
      expect.objectContaining({
        code: "invalid_request",
      })
    );
  });

  it("refuses create with a foreign returnUrl before writing a row", async () => {
    const c = definePayment({
      listeners: [],
      providers: [provider("manual", { bkash: true })],
    }).create({ PAYMENT_PROVIDER: "manual" });

    await expect(
      c.create({ ...order(), returnUrl: "https://evil.test/" })
    ).rejects.toThrow(expect.objectContaining({ code: "invalid_request" }));
    expect(store.rows.size).toBe(0);
  });
});

describe("callbacks", () => {
  const redirecting = (status: PaymentStatus = "successful") =>
    provider(
      "hosted",
      { card: true },
      {
        create: (_env, input) =>
          Promise.resolve({
            kind: "redirect",
            url: input.callbackUrl(`go/${input.payment.id}`),
          }),
        handleCallback: (_env, request) => {
          const id = new URL(request.url).searchParams.get("id") ?? "";
          return Promise.resolve({
            kind: "event",
            outcome: {
              paymentId: id,
              settledAmount: 125_000,
              status: status as "successful",
            },
          });
        },
      }
    );

  const env = {
    BETTER_AUTH_URL: "http://localhost:4000",
    PAYMENT_PROVIDER: "hosted",
  };

  it("builds the redirect on the api origin and applies a verdict once", async () => {
    const c = definePayment({
      listeners: [],
      providers: [redirecting()],
    }).create(env);
    const { next, payment } = await c.create(order("card"));

    expect(next).toStrictEqual({
      kind: "redirect",
      url: `http://localhost:4000/payment/callback/hosted/go/${payment.id}`,
    });

    const request = new Request(`http://localhost:4000/x?id=${payment.id}`, {
      method: "POST",
    });

    await expect(
      c.handleCallback("hosted", request, "ipn")
    ).resolves.toStrictEqual({
      kind: "event",
    });

    // A replay changes nothing and appends no second event.
    await c.handleCallback("hosted", request, "ipn");

    expect(store.rows.get(payment.id)?.status).toBe("successful");
    expect(store.rows.get(payment.id)?.settledAmount).toBe(125_000);
    expect(store.events).toHaveLength(2);
  });

  it("answers not_found for a provider that is not listed", async () => {
    const c = definePayment({
      listeners: [],
      providers: [redirecting()],
    }).create(env);

    await expect(
      c.handleCallback("other", new Request("http://localhost/"), "")
    ).rejects.toThrow(expect.objectContaining({ code: "not_found" }));
  });

  it("answers callback_invalid when a provider reports on a payment it does not own", async () => {
    const reg = definePayment({
      listeners: [],
      providers: [redirecting(), provider("manual", { bkash: true })],
    });
    const c = reg.create({ ...env, PAYMENT_PROVIDER: "hosted,manual" });
    const { payment } = await c.create(order("bkash"));

    await expect(
      c.handleCallback(
        "hosted",
        new Request(`http://localhost/x?id=${payment.id}`),
        ""
      )
    ).rejects.toThrow(expect.objectContaining({ code: "callback_invalid" }));
  });
});
