// Tests for the bKash provider: checkout, the browser return, the webhook, refunds and
// the token job, against the V2 (non-beta) wire shapes.
//
// The database, the KV store and bKash itself are fakes: `fetch` is replaced for each
// test and answers from a route table. A route may answer a plain object (HTTP 200), a
// `Response`, or an `Error` to reject the request.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BKASH_TOKEN_JOB,
  bkash,
  bkashTokenJob,
  bkashTokenSchedule,
  runBkashToken,
} from "./bkash";
import {
  definePayment,
  setPaymentProviderEnv,
  setPaymentStoreResolver,
} from "../index";
import type { Payment, PaymentEventRecord, PaymentStore } from "../index";
import type { KvClient } from "@repo/kv";

// The barrel reads the project's own payment listeners, which can import anything. These
// tests register their own.
vi.mock(import("../listeners.generated"), () => ({ paymentListeners: [] }));

const ENV = {
  BETTER_AUTH_URL: "http://localhost:4000",
  BKASH_APP_KEY: "key",
  BKASH_APP_SECRET: "secret",
  BKASH_PASSWORD: "pass",
  BKASH_USERNAME: "user",
  KV_PROVIDER: "memory",
  PAYMENT_PROVIDER: "bkash",
};

const SANDBOX = "https://tokenized.sandbox.bka.sh/v2";
const CREATE = "/tokenized-checkout/payment/create";
const EXECUTE = "/tokenized-checkout/payment/execute";
const QUERY = "/tokenized-checkout/query/payment";
const REFUND = "/tokenized-checkout/refund/payment/transaction";
const REFUND_STATUS = "/tokenized-checkout/refund/payment/status";
const GRANT = "/tokenized-checkout/auth/grant-token";
const REFRESH = "/tokenized-checkout/auth/refresh-token";

let rows: Map<string, Payment>;
let events: PaymentEventRecord[];
let kvData: Map<string, unknown>;
let calls: {
  path: string;
  body: Record<string, string>;
  headers: Headers;
  signal: AbortSignal | null | undefined;
}[];
let routes: Record<string, (body: Record<string, string>) => unknown>;
const realFetch = globalThis.fetch;

function fakeStore(): PaymentStore {
  const store: PaymentStore = {
    transaction(body) {
      return body(store);
    },
    appendEvent(record) {
      events.push(record);
      return Promise.resolve();
    },
    findPayment: (id) => Promise.resolve(rows.get(id)),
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
        settledAt: null,
        status: "pending",
        submittedAt: null,
        transactionId: null,
        transactionIdNormalized: null,
        updatedAt: now,
      };
      rows.set(row.id, payment);
      return Promise.resolve(payment);
    },
    insertRefund: (record) =>
      Promise.resolve({ ...record, createdAt: new Date(), id: "r_1" }),
    releaseRefund(id, amount) {
      const row = rows.get(id);
      if (row) {
        rows.set(id, { ...row, refundedAmount: row.refundedAmount - amount });
      }
      return Promise.resolve();
    },
    reserveRefund(id, amount) {
      const row = rows.get(id);
      if (!row) {
        return Promise.resolve(undefined);
      }
      const next = { ...row, refundedAmount: row.refundedAmount + amount };
      rows.set(id, next);
      return Promise.resolve(next);
    },
    transition(id, from, to, patch) {
      const row = rows.get(id);
      if (!row || !from.includes(row.status)) {
        return Promise.resolve(undefined);
      }
      const next = { ...row, ...patch, status: to };
      rows.set(id, next);
      return Promise.resolve(next);
    },
    updatePayment(id, patch) {
      const row = rows.get(id);
      if (!row) {
        return Promise.resolve(undefined);
      }
      const next = { ...row, ...patch };
      rows.set(id, next);
      return Promise.resolve(next);
    },
  };
  return store;
}

/** The slice of `KvClient` the provider uses, over a Map. TTLs are ignored. */
function fakeKv(): KvClient {
  return {
    get: <T>(key: string) =>
      Promise.resolve((kvData.get(key) as T | undefined) ?? null),
    key: ({ namespace, parts }: { namespace: string; parts: string[] }) =>
      [namespace, ...parts].join(":"),
    set: (key: string, value: unknown) => {
      kvData.set(key, value);
      return Promise.resolve(undefined);
    },
  } as unknown as KvClient;
}

const deps = { store: () => fakeKv() };
const client = (env: Record<string, string> = ENV) =>
  definePayment({ listeners: [], providers: [bkash(deps)] }).create(env);

const order = {
  amount: 49_900,
  currency: "BDT",
  method: "bkash",
  referenceId: "o_1",
  referenceType: "order",
  returnUrl: "http://localhost:3000/orders/o_1",
};

function freshToken(): void {
  kvData.set("payment:bkash:token", {
    expiresAt: Date.now() + 3_600_000,
    idToken: "tok",
    refreshToken: "ref",
    refreshedAt: Date.now(),
  });
}

function timeout(): Error {
  const error = new Error("The operation was aborted due to timeout");
  error.name = "TimeoutError";
  return error;
}

/** The V2 create answer, as the specification's sample shapes it. */
const createAnswer = () => ({
  amount: "499.00",
  bkashURL: "https://sandbox.payment.bkash.com/?paymentId=P1",
  currency: "BDT",
  intent: "sale",
  paymentId: "P1",
  signature: "SIG1",
  transactionStatus: "Initiated",
});

/** Create a payment against a create route that answers paymentId `P1`. */
async function created(): Promise<Payment> {
  routes[CREATE] = createAnswer;
  const { payment } = await client().create(order);
  return payment;
}

/** An `execute` answer: the invoice under `merchantInvoiceNumber`. */
function executed(payment: Payment, extra: Record<string, string> = {}) {
  return () => ({
    amount: "499",
    currency: "BDT",
    merchantInvoiceNumber: payment.id,
    payerAccount: "01770618567",
    paymentId: "P1",
    transactionStatus: "Completed",
    trxId: "abc123",
    ...extra,
  });
}

/** A `query/payment` answer: the invoice under `merchantInvoice`. */
function queried(payment: Payment, extra: Record<string, string> = {}) {
  return () => ({
    amount: "499.00",
    currency: "BDT",
    merchantInvoice: payment.id,
    paymentId: "P1",
    transactionStatus: "Completed",
    trxId: "abc123",
    ...extra,
  });
}

function returning(payment: Payment, query: string) {
  return client().handleCallback(
    "bkash",
    new Request(
      `http://localhost:4000/payment/callback/bkash/return/${payment.id}?${query}`
    ),
    `return/${payment.id}`
  );
}

/** A payment created, executed and settled, ready to refund. */
async function settled(): Promise<Payment> {
  const payment = await created();
  routes[EXECUTE] = executed(payment);
  await returning(payment, "paymentID=P1&status=success");
  const row = rows.get(payment.id);

  expect.assert(row);

  return row;
}

/** One "already completed" execute code, settled through `query/payment`. */
function expectFallThrough(code: string) {
  return async () => {
    const payment = await created();
    routes[EXECUTE] = () => ({ errorMessageEn: "done", externalCode: code });
    routes[QUERY] = queried(payment);
    await returning(payment, "paymentID=P1&status=success");

    expect(rows.get(payment.id)?.status).toBe("successful");
  };
}

beforeEach(() => {
  rows = new Map();
  events = [];
  kvData = new Map();
  calls = [];
  routes = {};
  setPaymentStoreResolver(fakeStore);
  freshToken();
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const path = url.startsWith(SANDBOX) ? url.slice(SANDBOX.length) : url;
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<
      string,
      string
    >;
    calls.push({
      body,
      headers: new Headers(init?.headers),
      path,
      signal: init?.signal,
    });
    const route = routes[path];
    if (!route) {
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    }
    const answer = route(body);
    if (answer instanceof Error) {
      return Promise.reject(answer);
    }
    if (answer instanceof Response) {
      return Promise.resolve(answer);
    }
    return Promise.resolve(Response.json(answer));
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("payment-bkash: checkout", () => {
  it("offers bkash only when configured", () => {
    expect(
      client()
        .methods()
        .map((m) => m.id)
    ).toStrictEqual(["bkash"]);

    const { BKASH_APP_KEY: _key, ...missing } = ENV;

    expect(client(missing).methods()).toStrictEqual([]);
  });

  it("create posts the V2 body and keeps bKash's paymentId and signature", async () => {
    routes[CREATE] = createAnswer;
    const { next, payment } = await client().create(order);

    expect(next).toStrictEqual({
      kind: "redirect",
      url: "https://sandbox.payment.bkash.com/?paymentId=P1",
    });
    expect(payment.providerData).toStrictEqual({
      paymentId: "P1",
      signature: "SIG1",
    });

    const call = calls[0];

    expect(call?.path).toBe(CREATE);
    expect(call?.body).toStrictEqual({
      amount: "499.00",
      callbackURL: `http://localhost:4000/payment/callback/bkash/return/${payment.id}`,
      currency: "BDT",
      intent: "sale",
      merchantInvoiceNumber: payment.id,
      payerReference: "o_1",
    });
    expect(call?.headers.get("authorization")).toBe("tok");
    expect(call?.headers.get("x-app-key")).toBe("key");
    expect(call?.signal, "every call carries a timeout signal").toBeInstanceOf(
      AbortSignal
    );
  });

  it("accepts the redirect URL spelled bKashURL", async () => {
    routes[CREATE] = () => ({
      bKashURL: "https://sandbox.payment.bkash.com/?paymentId=P1",
      paymentId: "P1",
    });
    const { next } = await client().create(order);

    expect(next).toStrictEqual({
      kind: "redirect",
      url: "https://sandbox.payment.bkash.com/?paymentId=P1",
    });
  });

  it("refuses a currency other than BDT and fails the row", async () => {
    await expect(
      client().create({ ...order, currency: "USD" })
    ).rejects.toThrow(
      expect.objectContaining({
        code: "invalid_request",
      })
    );
    expect([...rows.values()][0]?.status).toBe("failed");
  });

  it("maps an externalCode refusal and keeps bKash's message", async () => {
    routes[CREATE] = () => ({
      errorMessageEn: "Invalid amount",
      externalCode: "2006",
    });

    await expect(client().create(order)).rejects.toThrow(
      expect.toSatisfy((error: Error) => {
        expect((error as { code?: string }).code).toBe("invalid_request");
        expect((error as { providerCode?: string }).providerCode).toBe("2006");
        expect(error.message).toMatch(/Invalid amount$/);

        return true;
      })
    );
  });

  it("reads an error answer on HTTP 400 for its code", async () => {
    routes[CREATE] = () =>
      Response.json(
        {
          errorMessageEn: "Invalid Merchant Callback URL",
          externalCode: "2049",
        },
        { status: 400 }
      );

    await expect(client().create(order)).rejects.toThrow(
      expect.objectContaining({
        code: "invalid_request",
        providerCode: "2049",
      })
    );
  });

  it("a 5xx with no code is retryable, a 4xx with no code is not", async () => {
    routes[CREATE] = () => new Response("down", { status: 502 });

    await expect(client().create(order)).rejects.toThrow(
      expect.objectContaining({
        providerCode: "http_502",
        retryable: true,
      })
    );

    routes[CREATE] = () => new Response("", { status: 403 });

    await expect(client().create(order)).rejects.toThrow(
      expect.objectContaining({
        providerCode: "http_403",
        retryable: false,
      })
    );
  });

  it("treats 503 as maintenance and retryable", async () => {
    routes[CREATE] = () => ({
      errorMessageEn: "System is undergoing maintenance",
      externalCode: "503",
    });

    await expect(client().create(order)).rejects.toThrow(
      expect.objectContaining({
        code: "provider_error",
        providerCode: "503",
        retryable: true,
      })
    );
  });

  it("gives every call a 30-second timeout", async () => {
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    const asked: number[] = [];
    AbortSignal.timeout = (ms: number) => {
      asked.push(ms);
      return realTimeout(ms);
    };
    try {
      await created();
    } finally {
      AbortSignal.timeout = realTimeout;
    }

    expect(asked).toStrictEqual([30_000]);
  });

  it("maps an unknown code to provider_error, and 2056 is not retryable", async () => {
    routes[CREATE] = () => ({
      errorMessageEn: "Invalid Payment State",
      externalCode: "2056",
    });

    await expect(client().create(order)).rejects.toThrow(
      expect.objectContaining({
        code: "provider_error",
        providerCode: "2056",
        retryable: false,
      })
    );
  });

  it("a timeout throws retryable with providerCode timeout", async () => {
    routes[CREATE] = () => timeout();

    await expect(client().create(order)).rejects.toThrow(
      expect.objectContaining({
        code: "provider_error",
        providerCode: "timeout",
        retryable: true,
      })
    );
  });
});

describe("payment-bkash: the browser return", () => {
  it("executes a success and settles the payment from bKash's answer", async () => {
    const payment = await created();
    routes[EXECUTE] = executed(payment);
    const reply = await returning(
      payment,
      "paymentID=P1&status=success&signature=SIG1"
    );

    expect(reply).toStrictEqual({ kind: "redirect", url: order.returnUrl });
    expect(calls.at(-1)?.body).toStrictEqual({ paymentId: "P1" });

    const row = rows.get(payment.id);

    expect(row?.status).toBe("successful");
    expect(row?.settledAmount).toBe(49_900);
    expect(row?.transactionId).toBe("abc123");
    expect(row?.transactionIdNormalized).toBe("ABC123");
  });

  for (const code of ["2062", "2068", "2117"]) {
    it(
      `falls through to query/payment when execute answers ${code}`,
      expectFallThrough(code)
    );
  }

  it("falls through to query/payment when execute times out", async () => {
    const payment = await created();
    routes[EXECUTE] = () => timeout();
    routes[QUERY] = queried(payment);
    await returning(payment, "paymentID=P1&status=success");

    expect(rows.get(payment.id)?.status).toBe("successful");
    expect(calls.map((c) => c.path)).toStrictEqual([CREATE, EXECUTE, QUERY]);
  });

  it("leaves the payment pending when neither execute nor query answers", async () => {
    const payment = await created();
    routes[EXECUTE] = () => timeout();
    routes[QUERY] = () => timeout();

    await expect(
      returning(payment, "paymentID=P1&status=success")
    ).rejects.toThrow(
      expect.objectContaining({
        providerCode: "timeout",
        retryable: true,
      })
    );
    expect(rows.get(payment.id)?.status).toBe("pending");
  });

  it("a declined execute fails the payment and keeps bKash's message", async () => {
    const payment = await created();
    routes[EXECUTE] = () => ({
      errorMessageEn: "Insufficient Balance",
      externalCode: "2023",
    });
    await returning(payment, "paymentID=P1&status=success");
    const row = rows.get(payment.id);

    expect(row?.status).toBe("failed");
    expect(row?.providerData?.declineCode).toBe("2023");
    expect(row?.providerData?.declineMessage).toBe("Insufficient Balance");
  });

  it("an execute answering 2069 cancels the payment", async () => {
    const payment = await created();
    routes[EXECUTE] = () => ({
      errorMessageEn: "Transaction has already been cancelled",
      externalCode: "2069",
    });
    await returning(payment, "paymentID=P1&status=success");

    expect(rows.get(payment.id)?.status).toBe("cancelled");
  });

  it("reads a beta-shaped statusCode refusal, and statusCode 0000 as success", async () => {
    const refused = await created();
    routes[EXECUTE] = () => ({
      statusCode: "2023",
      statusMessage: "Insufficient Balance",
    });
    await returning(refused, "paymentID=P1&status=success");

    expect(rows.get(refused.id)?.status).toBe("failed");
    expect(rows.get(refused.id)?.providerData?.declineCode).toBe("2023");

    const paid = await created();
    routes[EXECUTE] = executed(paid, { statusCode: "0000" });
    await returning(paid, "paymentID=P1&status=success");

    expect(rows.get(paid.id)?.status).toBe("successful");
  });

  it("refuses an underpayment and leaves the payment pending", async () => {
    const payment = await created();
    routes[EXECUTE] = executed(payment, { amount: "4.99" });

    await expect(
      returning(payment, "paymentID=P1&status=success")
    ).rejects.toThrow(
      expect.objectContaining({
        code: "provider_error",
        providerCode: "mismatch",
      })
    );
    expect(rows.get(payment.id)?.status).toBe("pending");
  });

  it("refuses a query answer naming another invoice under merchantInvoice", async () => {
    const payment = await created();
    routes[EXECUTE] = () => ({ externalCode: "2117" });
    routes[QUERY] = queried(payment, { merchantInvoice: "someone-else" });

    await expect(
      returning(payment, "paymentID=P1&status=success")
    ).rejects.toThrow(
      expect.objectContaining({
        providerCode: "mismatch",
      })
    );
    expect(rows.get(payment.id)?.status).toBe("pending");
  });

  it("a cancelled checkout leaves the payment cancelled, after a status re-read", async () => {
    const payment = await created();
    routes[QUERY] = queried(payment, { transactionStatus: "Initiated" });
    await returning(payment, "paymentID=P1&status=cancel");

    expect(rows.get(payment.id)?.status).toBe("cancelled");
    expect(calls.map((c) => c.path)).toStrictEqual([CREATE, QUERY]);
  });

  it("a cancel that bKash reports completed settles instead", async () => {
    const payment = await created();
    routes[QUERY] = queried(payment);
    await returning(payment, "paymentID=P1&status=cancel");

    expect(rows.get(payment.id)?.status).toBe("successful");
  });

  it("a failure return marks the payment failed", async () => {
    const payment = await created();
    routes[QUERY] = queried(payment, { transactionStatus: "Initiated" });
    await returning(payment, "paymentID=P1&status=failure");

    expect(rows.get(payment.id)?.status).toBe("failed");
  });

  it("refuses a return whose paymentID the payment was not created with", async () => {
    const payment = await created();

    await expect(
      returning(payment, "paymentID=OTHER&status=cancel")
    ).rejects.toThrow(
      expect.objectContaining({
        code: "callback_invalid",
      })
    );
    expect(rows.get(payment.id)?.status).toBe("pending");
  });

  it("refuses a return whose signature differs from the create answer's", async () => {
    const payment = await created();

    await expect(
      returning(payment, "paymentID=P1&status=success&signature=FORGED")
    ).rejects.toThrow(expect.objectContaining({ code: "callback_invalid" }));
    expect(rows.get(payment.id)?.status).toBe("pending");
  });

  it("settles a row the beta API created, which keeps paymentID", async () => {
    const payment = await created();
    rows.set(payment.id, {
      ...payment,
      providerData: { paymentID: "P1" },
    });
    routes[EXECUTE] = executed(payment);
    await returning(payment, "paymentID=P1&status=success");

    expect(rows.get(payment.id)?.status).toBe("successful");
  });
});

describe("payment-bkash: the webhook", () => {
  const notify = (body: unknown) =>
    client().handleCallback(
      "bkash",
      new Request("http://localhost:4000/payment/callback/bkash/webhook", {
        body: JSON.stringify(body),
        method: "POST",
      }),
      "webhook"
    );

  it("settles from a query re-read, finding the row by merchantInvoice", async () => {
    const payment = await created();
    routes[QUERY] = queried(payment);
    const reply = await notify({
      Message: JSON.stringify({ paymentID: "P1" }),
    });

    expect(reply).toStrictEqual({ kind: "event" });
    expect(rows.get(payment.id)?.status).toBe("successful");
    expect(calls.at(-1)?.body).toStrictEqual({ paymentId: "P1" });
  });

  it("ignores a notification bKash does not recognise", async () => {
    await created();
    routes[QUERY] = () => ({
      errorMessageEn: "Invalid Payment ID",
      externalCode: "2002",
    });

    await expect(notify({ paymentId: "FORGED" })).resolves.toStrictEqual({
      kind: "ignored",
    });
  });

  it("never fetches a SubscribeURL off a bKash host", async () => {
    const reply = await notify({
      SubscribeURL: "https://evil.example/confirm",
      Type: "SubscriptionConfirmation",
    });

    expect(reply).toStrictEqual({ kind: "ignored" });
    expect(calls).toHaveLength(0);
  });
});

describe("payment-bkash: refunds", () => {
  it("refunds through the V2 refund API and records bKash's refundTrxId", async () => {
    const payment = await settled();
    routes[REFUND] = () => ({
      originalTrxId: "abc123",
      refundAmount: "100.00",
      refundTransactionStatus: "Completed",
      refundTrxId: "R1",
    });
    const { refund } = await client().refund(payment.id, {
      amount: 10_000,
      note: "damaged",
    });

    expect(refund.providerRefundId).toBe("R1");

    const call = calls.at(-1);

    expect(call?.path).toBe(REFUND);
    expect(call?.body).toStrictEqual({
      paymentId: "P1",
      reason: "damaged",
      refundAmount: "100.00",
      sku: "order",
      trxId: "abc123",
    });
  });

  it("maps a refused refund to declined and releases the reservation", async () => {
    const payment = await settled();
    routes[REFUND] = () => ({
      errorMessageEn:
        "The reversal amount cannot be greater than the original transaction amount",
      externalCode: "2026",
    });

    await expect(
      client().refund(payment.id, { amount: 10_000 })
    ).rejects.toThrow(
      expect.objectContaining({
        code: "declined",
        providerCode: "2026",
      })
    );
    expect(rows.get(payment.id)?.refundedAmount).toBe(0);
  });

  it("refuses a refund more than 60 days after settlement, before any call", async () => {
    const payment = await settled();
    rows.set(payment.id, {
      ...payment,
      settledAt: new Date(Date.now() - 61 * 24 * 60 * 60 * 1000),
    });
    const before = calls.length;

    await expect(
      client().refund(payment.id, { amount: 10_000 })
    ).rejects.toThrow(
      expect.objectContaining({
        code: "invalid_request",
        providerCode: "refund_window",
      })
    );
    expect(calls).toHaveLength(before);
  });

  it("refunds a row the beta API created", async () => {
    const payment = await settled();
    rows.set(payment.id, { ...payment, providerData: { paymentID: "P1" } });
    routes[REFUND] = () => ({
      refundTransactionStatus: "Completed",
      refundTrxId: "R1",
    });
    await client().refund(payment.id, { amount: 10_000 });

    expect(calls.at(-1)?.body.paymentId).toBe("P1");
  });

  describe("a refund call with no answer", () => {
    it("is recorded when refund/payment/status shows it landed", async () => {
      const payment = await settled();
      routes[REFUND] = () => timeout();
      routes[REFUND_STATUS] = () => ({
        originalTrxId: "abc123",
        refundTransactions: [
          {
            completedTime: "2026-12-15T10:00:00:000",
            refundAmount: "100.00",
            refundTransactionStatus: "Completed",
            refundTrxId: "R1",
          },
        ],
      });
      const { refund } = await client().refund(payment.id, { amount: 10_000 });

      expect(refund.providerRefundId).toBe("R1");
      expect(calls.at(-1)?.body).toStrictEqual({
        paymentId: "P1",
        trxId: "abc123",
      });
    });

    it("is refund_not_found and not retryable when refund/payment/status shows nothing moved", async () => {
      const payment = await settled();
      routes[REFUND] = () => timeout();
      routes[REFUND_STATUS] = () => ({
        originalTrxId: "abc123",
        refundTransactions: [],
      });

      await expect(
        client().refund(payment.id, { amount: 10_000 })
      ).rejects.toThrow(
        expect.objectContaining({
          code: "provider_error",
          providerCode: "refund_not_found",
          retryable: false,
        })
      );
      expect(rows.get(payment.id)?.refundedAmount).toBe(0);
    });

    it("counts an earlier refund and records the newest refundTrxId", async () => {
      const payment = await settled();
      rows.set(payment.id, { ...payment, refundedAmount: 5000 });
      routes[REFUND] = () => timeout();
      routes[REFUND_STATUS] = () => ({
        refundTransactions: [
          {
            completedTime: "2026-12-15T11:00:00:000",
            refundAmount: "100.00",
            refundTransactionStatus: "Completed",
            refundTrxId: "R1",
          },
          {
            completedTime: "2026-12-15T10:00:00:000",
            refundAmount: "50.00",
            refundTransactionStatus: "Completed",
            refundTrxId: "R0",
          },
        ],
      });
      const { refund } = await client().refund(payment.id, { amount: 10_000 });

      expect(refund.providerRefundId).toBe("R1");
    });

    it("is refund_not_found when only the earlier refund shows", async () => {
      const payment = await settled();
      rows.set(payment.id, { ...payment, refundedAmount: 5000 });
      routes[REFUND] = () => timeout();
      routes[REFUND_STATUS] = () => ({
        refundTransactions: [
          {
            refundAmount: "50.00",
            refundTransactionStatus: "Completed",
            refundTrxId: "R0",
          },
        ],
      });

      await expect(
        client().refund(payment.id, { amount: 10_000 })
      ).rejects.toThrow(
        expect.objectContaining({
          providerCode: "refund_not_found",
          retryable: false,
        })
      );
      expect(rows.get(payment.id)?.refundedAmount).toBe(5000);
    });

    it("is unknown and not retryable when the sum fits neither case", async () => {
      const payment = await settled();
      routes[REFUND] = () => timeout();
      routes[REFUND_STATUS] = () => ({
        refundTransactions: [
          { refundAmount: "50.00", refundTransactionStatus: "Completed" },
        ],
      });

      await expect(
        client().refund(payment.id, { amount: 10_000 })
      ).rejects.toThrow(
        expect.objectContaining({
          providerCode: "refund_unknown",
          retryable: false,
        })
      );
    });
  });
});

describe("payment-bkash: the token job", () => {
  const now = new Date("2026-10-25T00:00:00Z");
  const stored = (msFromNow: number) =>
    kvData.set("payment:bkash:token", {
      expiresAt: now.getTime() + msFromNow,
      idToken: "old",
      refreshToken: "ref",
      refreshedAt: now.getTime(),
    });
  const granted = () => ({
    expires_in: "3600",
    id_token: "new",
    refresh_token: "ref2",
    token_type: "Bearer",
  });

  it("registers a quarter-hour schedule for its own job", () => {
    expect(bkashTokenSchedule()).toStrictEqual({
      cron: "*/15 * * * *",
      job: BKASH_TOKEN_JOB,
      name: "payment.bkash.token.quarter-hour",
      payload: {},
    });
    expect(bkashTokenJob(deps).name).toBe(BKASH_TOKEN_JOB);
  });

  it("does nothing while the token has more than 20 minutes left", async () => {
    stored(30 * 60_000);

    await expect(runBkashToken(fakeKv(), ENV, now)).resolves.toBe("none");
    expect(calls).toHaveLength(0);
  });

  it("refreshes inside the 20-minute window with the V2 body and headers", async () => {
    stored(10 * 60_000);
    routes[REFRESH] = granted;

    await expect(runBkashToken(fakeKv(), ENV, now)).resolves.toBe("refreshed");

    const record = kvData.get("payment:bkash:token") as {
      idToken: string;
      expiresAt: number;
    };

    expect(record.idToken).toBe("new");
    expect(record.expiresAt).toBe(now.getTime() + 3_600_000);

    const call = calls[0];

    expect(call?.body).toStrictEqual({
      app_key: "key",
      app_secret: "secret",
      refresh_token: "ref",
    });
    expect(call?.headers.get("username")).toBe("user");
    expect(call?.headers.get("password")).toBe("pass");
  });

  it("falls a refused refresh through to a grant", async () => {
    stored(-1);
    routes[REFRESH] = () => ({
      errorMessageEn: "Invalid refresh token",
      externalCode: "9999",
    });
    routes[GRANT] = granted;

    await expect(runBkashToken(fakeKv(), ENV, now)).resolves.toBe("granted");
  });

  it("a refused grant dead-letters with bKash's code and message", async () => {
    kvData.clear();
    routes[GRANT] = () => ({
      errorMessageEn: "App key does not exist",
      externalCode: "9999",
    });

    await expect(runBkashToken(fakeKv(), ENV, now)).rejects.toThrow(
      expect.toSatisfy((error: Error) => {
        expect((error as { providerCode?: string }).providerCode).toBe("9999");
        expect((error as { retryable?: boolean }).retryable).toBe(false);
        expect(error.message).toMatch(/App key does not exist$/);

        return true;
      })
    );
  });

  it("a grant answer with no id_token is a refusal", async () => {
    kvData.clear();
    routes[GRANT] = () => ({ token_type: "Bearer" });

    await expect(runBkashToken(fakeKv(), ENV, now)).rejects.toThrow(
      expect.objectContaining({
        providerCode: "no_token",
      })
    );
    expect(kvData.get("payment:bkash:token")).toBeUndefined();
  });

  it("skips when the provider is not configured", async () => {
    await expect(
      runBkashToken(fakeKv(), { KV_PROVIDER: "memory" }, now)
    ).resolves.toBe("skipped");
  });

  it("the registered job reads env through the provider env port", async () => {
    kvData.clear();
    routes[GRANT] = granted;
    setPaymentProviderEnv(ENV);
    await bkashTokenJob(deps).run({}, {});

    expect(
      (kvData.get("payment:bkash:token") as { idToken: string }).idToken
    ).toBe("new");
  });

  it("a cold start grants once and a concurrent one is told to retry", async () => {
    kvData.clear();
    routes[GRANT] = granted;
    routes[CREATE] = createAnswer;
    kvData.set("payment:bkash:token:granting", Date.now());

    await expect(client().create(order)).rejects.toThrow(
      expect.objectContaining({
        providerCode: "token_pending",
        retryable: true,
      })
    );

    kvData.delete("payment:bkash:token:granting");
    await client().create(order);

    expect(calls.filter((c) => c.path === GRANT)).toHaveLength(1);
  });
});
