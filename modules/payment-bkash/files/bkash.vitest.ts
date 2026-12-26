// Tests for the bKash provider: checkout, the browser return, the webhook, refunds and the
// token job, against the V2 (non-beta) wire shapes. Repo-only: the descriptor ships
// `bkash.ts` and `env.ts` and nothing else. It runs on `node:test` via `pnpm test:modules`.
//
// `../index` resolves through the shim beside this module to the real `packages/payment`
// barrel, so the selection, the conditional update and the event rows are the ones a
// deployed Worker runs. The database, the KV store and bKash itself are fakes: `fetch` is
// replaced for each test and answers from a route table. A route may answer a plain object
// (HTTP 200), a `Response`, or an `Error` to reject the request.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  BKASH_TOKEN_JOB,
  bkash,
  bkashTokenJob,
  bkashTokenSchedule,
  runBkashToken,
} from "./bkash.ts";
import {
  definePayment,
  setPaymentProviderEnv,
  setPaymentStoreResolver,
} from "../index.ts";
import type { Payment, PaymentEventRecord, PaymentStore } from "../index.ts";
import type { KvClient } from "@repo/kv";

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
        return Promise.resolve();
      }
      const next = { ...row, refundedAmount: row.refundedAmount + amount };
      rows.set(id, next);
      return Promise.resolve(next);
    },
    transition(id, from, to, patch) {
      const row = rows.get(id);
      if (!row || !from.includes(row.status)) {
        return Promise.resolve();
      }
      const next = { ...row, ...patch, status: to };
      rows.set(id, next);
      return Promise.resolve(next);
    },
    updatePayment(id, patch) {
      const row = rows.get(id);
      if (!row) {
        return Promise.resolve();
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
      return Promise.resolve();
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
  assert.ok(row);
  return row;
}

/** One "already completed" execute code, settled through `query/payment`. */
function fallsThrough(code: string) {
  return async () => {
    const payment = await created();
    routes[EXECUTE] = () => ({ errorMessageEn: "done", externalCode: code });
    routes[QUERY] = queried(payment);
    await returning(payment, "paymentID=P1&status=success");
    assert.equal(rows.get(payment.id)?.status, "successful");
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
    assert.deepEqual(
      client()
        .methods()
        .map((m) => m.id),
      ["bkash"]
    );
    const { BKASH_APP_KEY: _key, ...missing } = ENV;
    assert.deepEqual(client(missing).methods(), []);
  });

  it("create posts the V2 body and keeps bKash's paymentId and signature", async () => {
    routes[CREATE] = createAnswer;
    const { next, payment } = await client().create(order);
    assert.deepEqual(next, {
      kind: "redirect",
      url: "https://sandbox.payment.bkash.com/?paymentId=P1",
    });
    assert.deepEqual(payment.providerData, {
      paymentId: "P1",
      signature: "SIG1",
    });
    const call = calls[0];
    assert.equal(call?.path, CREATE);
    assert.deepEqual(call?.body, {
      amount: "499.00",
      callbackURL: `http://localhost:4000/payment/callback/bkash/return/${payment.id}`,
      currency: "BDT",
      intent: "sale",
      merchantInvoiceNumber: payment.id,
      payerReference: "o_1",
    });
    assert.equal(call?.headers.get("authorization"), "tok");
    assert.equal(call?.headers.get("x-app-key"), "key");
    assert.ok(call?.signal, "every call carries a timeout signal");
  });

  it("accepts the redirect URL spelled bKashURL", async () => {
    routes[CREATE] = () => ({
      bKashURL: "https://sandbox.payment.bkash.com/?paymentId=P1",
      paymentId: "P1",
    });
    const { next } = await client().create(order);
    assert.deepEqual(next, {
      kind: "redirect",
      url: "https://sandbox.payment.bkash.com/?paymentId=P1",
    });
  });

  it("refuses a currency other than BDT and fails the row", async () => {
    await assert.rejects(client().create({ ...order, currency: "USD" }), {
      code: "invalid_request",
    });
    assert.equal([...rows.values()][0]?.status, "failed");
  });

  it("maps an externalCode refusal and keeps bKash's message", async () => {
    routes[CREATE] = () => ({
      errorMessageEn: "Invalid amount",
      externalCode: "2006",
    });
    await assert.rejects(client().create(order), (error: Error) => {
      assert.equal((error as { code?: string }).code, "invalid_request");
      assert.equal((error as { providerCode?: string }).providerCode, "2006");
      assert.match(error.message, /Invalid amount$/);
      return true;
    });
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
    await assert.rejects(client().create(order), {
      code: "invalid_request",
      providerCode: "2049",
    });
  });

  it("a 5xx with no code is retryable, a 4xx with no code is not", async () => {
    routes[CREATE] = () => new Response("down", { status: 502 });
    await assert.rejects(client().create(order), {
      providerCode: "http_502",
      retryable: true,
    });
    routes[CREATE] = () => new Response("", { status: 403 });
    await assert.rejects(client().create(order), {
      providerCode: "http_403",
      retryable: false,
    });
  });

  it("treats 503 as maintenance and retryable", async () => {
    routes[CREATE] = () => ({
      errorMessageEn: "System is undergoing maintenance",
      externalCode: "503",
    });
    await assert.rejects(client().create(order), {
      code: "provider_error",
      providerCode: "503",
      retryable: true,
    });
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
    assert.deepEqual(asked, [30_000]);
  });

  it("maps an unknown code to provider_error, and 2056 is not retryable", async () => {
    routes[CREATE] = () => ({
      errorMessageEn: "Invalid Payment State",
      externalCode: "2056",
    });
    await assert.rejects(client().create(order), {
      code: "provider_error",
      providerCode: "2056",
      retryable: false,
    });
  });

  it("a timeout throws retryable with providerCode timeout", async () => {
    routes[CREATE] = () => timeout();
    await assert.rejects(client().create(order), {
      code: "provider_error",
      providerCode: "timeout",
      retryable: true,
    });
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
    assert.deepEqual(reply, { kind: "redirect", url: order.returnUrl });
    assert.deepEqual(calls.at(-1)?.body, { paymentId: "P1" });
    const row = rows.get(payment.id);
    assert.equal(row?.status, "successful");
    assert.equal(row?.settledAmount, 49_900);
    assert.equal(row?.transactionId, "abc123");
    assert.equal(row?.transactionIdNormalized, "ABC123");
  });

  for (const code of ["2062", "2068", "2117"]) {
    it(
      `falls through to query/payment when execute answers ${code}`,
      fallsThrough(code)
    );
  }

  it("falls through to query/payment when execute times out", async () => {
    const payment = await created();
    routes[EXECUTE] = () => timeout();
    routes[QUERY] = queried(payment);
    await returning(payment, "paymentID=P1&status=success");
    assert.equal(rows.get(payment.id)?.status, "successful");
    assert.deepEqual(
      calls.map((c) => c.path),
      [CREATE, EXECUTE, QUERY]
    );
  });

  it("leaves the payment pending when neither execute nor query answers", async () => {
    const payment = await created();
    routes[EXECUTE] = () => timeout();
    routes[QUERY] = () => timeout();
    await assert.rejects(returning(payment, "paymentID=P1&status=success"), {
      providerCode: "timeout",
      retryable: true,
    });
    assert.equal(rows.get(payment.id)?.status, "pending");
  });

  it("a declined execute fails the payment and keeps bKash's message", async () => {
    const payment = await created();
    routes[EXECUTE] = () => ({
      errorMessageEn: "Insufficient Balance",
      externalCode: "2023",
    });
    await returning(payment, "paymentID=P1&status=success");
    const row = rows.get(payment.id);
    assert.equal(row?.status, "failed");
    assert.equal(row?.providerData?.declineCode, "2023");
    assert.equal(row?.providerData?.declineMessage, "Insufficient Balance");
  });

  it("an execute answering 2069 cancels the payment", async () => {
    const payment = await created();
    routes[EXECUTE] = () => ({
      errorMessageEn: "Transaction has already been cancelled",
      externalCode: "2069",
    });
    await returning(payment, "paymentID=P1&status=success");
    assert.equal(rows.get(payment.id)?.status, "cancelled");
  });

  it("reads a beta-shaped statusCode refusal, and statusCode 0000 as success", async () => {
    const refused = await created();
    routes[EXECUTE] = () => ({
      statusCode: "2023",
      statusMessage: "Insufficient Balance",
    });
    await returning(refused, "paymentID=P1&status=success");
    assert.equal(rows.get(refused.id)?.status, "failed");
    assert.equal(rows.get(refused.id)?.providerData?.declineCode, "2023");

    const paid = await created();
    routes[EXECUTE] = executed(paid, { statusCode: "0000" });
    await returning(paid, "paymentID=P1&status=success");
    assert.equal(rows.get(paid.id)?.status, "successful");
  });

  it("refuses an underpayment and leaves the payment pending", async () => {
    const payment = await created();
    routes[EXECUTE] = executed(payment, { amount: "4.99" });
    await assert.rejects(returning(payment, "paymentID=P1&status=success"), {
      code: "provider_error",
      providerCode: "mismatch",
    });
    assert.equal(rows.get(payment.id)?.status, "pending");
  });

  it("refuses a query answer naming another invoice under merchantInvoice", async () => {
    const payment = await created();
    routes[EXECUTE] = () => ({ externalCode: "2117" });
    routes[QUERY] = queried(payment, { merchantInvoice: "someone-else" });
    await assert.rejects(returning(payment, "paymentID=P1&status=success"), {
      providerCode: "mismatch",
    });
    assert.equal(rows.get(payment.id)?.status, "pending");
  });

  it("a cancelled checkout leaves the payment cancelled, after a status re-read", async () => {
    const payment = await created();
    routes[QUERY] = queried(payment, { transactionStatus: "Initiated" });
    await returning(payment, "paymentID=P1&status=cancel");
    assert.equal(rows.get(payment.id)?.status, "cancelled");
    assert.deepEqual(
      calls.map((c) => c.path),
      [CREATE, QUERY]
    );
  });

  it("a cancel that bKash reports completed settles instead", async () => {
    const payment = await created();
    routes[QUERY] = queried(payment);
    await returning(payment, "paymentID=P1&status=cancel");
    assert.equal(rows.get(payment.id)?.status, "successful");
  });

  it("a failure return marks the payment failed", async () => {
    const payment = await created();
    routes[QUERY] = queried(payment, { transactionStatus: "Initiated" });
    await returning(payment, "paymentID=P1&status=failure");
    assert.equal(rows.get(payment.id)?.status, "failed");
  });

  it("refuses a return whose paymentID the payment was not created with", async () => {
    const payment = await created();
    await assert.rejects(returning(payment, "paymentID=OTHER&status=cancel"), {
      code: "callback_invalid",
    });
    assert.equal(rows.get(payment.id)?.status, "pending");
  });

  it("refuses a return whose signature differs from the create answer's", async () => {
    const payment = await created();
    await assert.rejects(
      returning(payment, "paymentID=P1&status=success&signature=FORGED"),
      { code: "callback_invalid" }
    );
    assert.equal(rows.get(payment.id)?.status, "pending");
  });

  it("settles a row the beta API created, which keeps paymentID", async () => {
    const payment = await created();
    rows.set(payment.id, {
      ...payment,
      providerData: { paymentID: "P1" },
    });
    routes[EXECUTE] = executed(payment);
    await returning(payment, "paymentID=P1&status=success");
    assert.equal(rows.get(payment.id)?.status, "successful");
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
    assert.deepEqual(reply, { kind: "event" });
    assert.equal(rows.get(payment.id)?.status, "successful");
    assert.deepEqual(calls.at(-1)?.body, { paymentId: "P1" });
  });

  it("ignores a notification bKash does not recognise", async () => {
    await created();
    routes[QUERY] = () => ({
      errorMessageEn: "Invalid Payment ID",
      externalCode: "2002",
    });
    assert.deepEqual(await notify({ paymentId: "FORGED" }), {
      kind: "ignored",
    });
  });

  it("never fetches a SubscribeURL off a bKash host", async () => {
    const reply = await notify({
      SubscribeURL: "https://evil.example/confirm",
      Type: "SubscriptionConfirmation",
    });
    assert.deepEqual(reply, { kind: "ignored" });
    assert.equal(calls.length, 0);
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
    assert.equal(refund.providerRefundId, "R1");
    const call = calls.at(-1);
    assert.equal(call?.path, REFUND);
    assert.deepEqual(call?.body, {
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
    await assert.rejects(client().refund(payment.id, { amount: 10_000 }), {
      code: "declined",
      providerCode: "2026",
    });
    assert.equal(rows.get(payment.id)?.refundedAmount, 0);
  });

  it("refuses a refund more than 60 days after settlement, before any call", async () => {
    const payment = await settled();
    rows.set(payment.id, {
      ...payment,
      settledAt: new Date(Date.now() - 61 * 24 * 60 * 60 * 1000),
    });
    const before = calls.length;
    await assert.rejects(client().refund(payment.id, { amount: 10_000 }), {
      code: "invalid_request",
      providerCode: "refund_window",
    });
    assert.equal(calls.length, before);
  });

  it("refunds a row the beta API created", async () => {
    const payment = await settled();
    rows.set(payment.id, { ...payment, providerData: { paymentID: "P1" } });
    routes[REFUND] = () => ({
      refundTransactionStatus: "Completed",
      refundTrxId: "R1",
    });
    await client().refund(payment.id, { amount: 10_000 });
    assert.equal(calls.at(-1)?.body.paymentId, "P1");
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
      assert.equal(refund.providerRefundId, "R1");
      assert.deepEqual(calls.at(-1)?.body, {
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
      await assert.rejects(client().refund(payment.id, { amount: 10_000 }), {
        code: "provider_error",
        providerCode: "refund_not_found",
        retryable: false,
      });
      assert.equal(rows.get(payment.id)?.refundedAmount, 0);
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
      assert.equal(refund.providerRefundId, "R1");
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
      await assert.rejects(client().refund(payment.id, { amount: 10_000 }), {
        providerCode: "refund_not_found",
        retryable: false,
      });
      assert.equal(rows.get(payment.id)?.refundedAmount, 5000);
    });

    it("is unknown and not retryable when the sum fits neither case", async () => {
      const payment = await settled();
      routes[REFUND] = () => timeout();
      routes[REFUND_STATUS] = () => ({
        refundTransactions: [
          { refundAmount: "50.00", refundTransactionStatus: "Completed" },
        ],
      });
      await assert.rejects(client().refund(payment.id, { amount: 10_000 }), {
        providerCode: "refund_unknown",
        retryable: false,
      });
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
    assert.deepEqual(bkashTokenSchedule(), {
      cron: "*/15 * * * *",
      job: BKASH_TOKEN_JOB,
      name: "payment.bkash.token.quarter-hour",
      payload: {},
    });
    assert.equal(bkashTokenJob(deps).name, BKASH_TOKEN_JOB);
  });

  it("does nothing while the token has more than 20 minutes left", async () => {
    stored(30 * 60_000);
    assert.equal(await runBkashToken(fakeKv(), ENV, now), "none");
    assert.equal(calls.length, 0);
  });

  it("refreshes inside the 20-minute window with the V2 body and headers", async () => {
    stored(10 * 60_000);
    routes[REFRESH] = granted;
    assert.equal(await runBkashToken(fakeKv(), ENV, now), "refreshed");
    const record = kvData.get("payment:bkash:token") as {
      idToken: string;
      expiresAt: number;
    };
    assert.equal(record.idToken, "new");
    assert.equal(record.expiresAt, now.getTime() + 3_600_000);
    const call = calls[0];
    assert.deepEqual(call?.body, {
      app_key: "key",
      app_secret: "secret",
      refresh_token: "ref",
    });
    assert.equal(call?.headers.get("username"), "user");
    assert.equal(call?.headers.get("password"), "pass");
  });

  it("falls a refused refresh through to a grant", async () => {
    stored(-1);
    routes[REFRESH] = () => ({
      errorMessageEn: "Invalid refresh token",
      externalCode: "9999",
    });
    routes[GRANT] = granted;
    assert.equal(await runBkashToken(fakeKv(), ENV, now), "granted");
  });

  it("a refused grant dead-letters with bKash's code and message", async () => {
    kvData.clear();
    routes[GRANT] = () => ({
      errorMessageEn: "App key does not exist",
      externalCode: "9999",
    });
    await assert.rejects(runBkashToken(fakeKv(), ENV, now), (error: Error) => {
      assert.equal((error as { providerCode?: string }).providerCode, "9999");
      assert.equal((error as { retryable?: boolean }).retryable, false);
      assert.match(error.message, /App key does not exist$/);
      return true;
    });
  });

  it("a grant answer with no id_token is a refusal", async () => {
    kvData.clear();
    routes[GRANT] = () => ({ token_type: "Bearer" });
    await assert.rejects(runBkashToken(fakeKv(), ENV, now), {
      providerCode: "no_token",
    });
    assert.equal(kvData.get("payment:bkash:token"), undefined);
  });

  it("skips when the provider is not configured", async () => {
    assert.equal(
      await runBkashToken(fakeKv(), { KV_PROVIDER: "memory" }, now),
      "skipped"
    );
  });

  it("the registered job reads env through the provider env port", async () => {
    kvData.clear();
    routes[GRANT] = granted;
    setPaymentProviderEnv(ENV);
    await bkashTokenJob(deps).run({}, {});
    assert.equal(
      (kvData.get("payment:bkash:token") as { idToken: string }).idToken,
      "new"
    );
  });

  it("a cold start grants once and a concurrent one is told to retry", async () => {
    kvData.clear();
    routes[GRANT] = granted;
    routes[CREATE] = createAnswer;
    kvData.set("payment:bkash:token:granting", Date.now());
    await assert.rejects(client().create(order), {
      providerCode: "token_pending",
      retryable: true,
    });
    kvData.delete("payment:bkash:token:granting");
    await client().create(order);
    assert.equal(calls.filter((c) => c.path === GRANT).length, 1);
  });
});
