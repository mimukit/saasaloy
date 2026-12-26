// Tests for the SSLCOMMERZ provider: the session `create` opens, the IPN and browser
// returns `handleCallback` verifies against the gateway, and the refund API.
//
// The database is a fake, and `fetch` answers as the gateway would.
//
// The routing case loads `payment-manual` too.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { manual } from "./manual";
import { sslcommerz } from "./sslcommerz";
import { definePayment, setPaymentStoreResolver } from "../index";
import type {
  Payment,
  PaymentEventRecord,
  PaymentRefund,
  PaymentStore,
} from "../index";

// The barrel reads the project's own payment listeners, which can import anything. These
// tests register their own.
vi.mock(import("../listeners.generated"), () => ({ paymentListeners: [] }));

const ENV = {
  BETTER_AUTH_URL: "http://localhost:4000",
  PAYMENT_PROVIDER: "sslcommerz",
  SSLCOMMERZ_RECEIPT_EMAIL: "payments@example.com",
  SSLCOMMERZ_STORE_ID: "teststore",
  SSLCOMMERZ_STORE_PASSWORD: "secret",
};

const SANDBOX = "https://sandbox.sslcommerz.com";

let rows: Map<string, Payment>;
let events: PaymentEventRecord[];
let refunds: PaymentRefund[];
let calls: { url: string; init: RequestInit | undefined }[];
let gateway: (url: URL, init: RequestInit | undefined) => unknown;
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
        status: "pending",
        submittedAt: null,
        settledAt: null,
        transactionId: null,
        transactionIdNormalized: null,
        updatedAt: now,
      };
      rows.set(row.id, payment);
      return Promise.resolve(payment);
    },
    insertRefund(record) {
      const refund = { ...record, createdAt: new Date(), id: "r_1" };
      refunds.push(refund);
      return Promise.resolve(refund);
    },
    releaseRefund: () => Promise.resolve(),
    reserveRefund: (id) => Promise.resolve(rows.get(id)),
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

const client = (env: Record<string, unknown> = ENV) =>
  definePayment({ listeners: [], providers: [sslcommerz()] }).create(env);

const order = {
  amount: 125_000,
  currency: "BDT",
  method: "card",
  referenceId: "o_1",
  referenceType: "order",
  returnUrl: "http://localhost:3000/orders/o_1",
};

/** The validator's answer for a payment that went through, as the gateway writes it. */
function validAnswer(payment: Payment, overrides: Record<string, string> = {}) {
  return {
    amount: "1250.00",
    bank_tran_id: "BANK123",
    currency_amount: "1250.00",
    currency_type: "BDT",
    risk_level: "0",
    status: "VALID",
    store_amount: "1218.75",
    tran_id: payment.id,
    val_id: "VAL1",
    ...overrides,
  };
}

/** A gateway that opens every session and validates `VAL1` as `answer`. */
function gatewayWith(answer: (payment: Payment) => unknown) {
  gateway = (url) => {
    if (url.pathname === "/gwprocess/v4/api.php") {
      return {
        GatewayPageURL: `${SANDBOX}/EasyCheckOut/abc`,
        sessionkey: "abc",
        status: "SUCCESS",
      };
    }
    if (url.pathname === "/validator/api/validationserverAPI.php") {
      const payment = [...rows.values()][0];
      return url.searchParams.get("val_id") === "VAL1" && payment
        ? answer(payment)
        : { status: "INVALID_TRANSACTION" };
    }
    throw new Error(`unexpected gateway call ${url.toString()}`);
  };
}

function post(path: string, fields: Record<string, string>): Request {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    body.set(key, value);
  }
  return new Request(
    `http://localhost:4000/payment/callback/sslcommerz/${path}`,
    { body, method: "POST" }
  );
}

/** Post an IPN the gateway's answer contradicts, and expect the payment left alone. */
async function expectTamperedRefused(
  fields: Record<string, string>,
  answer: Record<string, string> | undefined
): Promise<void> {
  const { payment } = await client().create(order);
  if (answer) {
    gatewayWith((p) => validAnswer(p, answer));
  }

  await expect(
    client().handleCallback(
      "sslcommerz",
      post("ipn", { status: "VALID", tran_id: payment.id, ...fields }),
      "ipn"
    )
  ).rejects.toThrow(expect.objectContaining({ code: "callback_invalid" }));
  expect(rows.get(payment.id)?.status).toBe("pending");
}

beforeEach(() => {
  rows = new Map();
  events = [];
  refunds = [];
  calls = [];
  gatewayWith((payment) => validAnswer(payment));
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    calls.push({ init, url: url.toString() });
    try {
      return Promise.resolve(Response.json(gateway(url, init)));
    } catch (error) {
      return Promise.reject(error);
    }
  };
  setPaymentStoreResolver(fakeStore);
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("payment-sslcommerz", () => {
  it("offers card, and only when the store is configured", () => {
    expect(
      sslcommerz()
        .methods(ENV)
        .map((m) => [m.id, m.available])
    ).toStrictEqual([["card", true]]);
    expect(
      sslcommerz()
        .methods({})
        .map((m) => [m.id, m.available])
    ).toStrictEqual([["card", false]]);
  });

  it("opens a sandbox session with the payment id as tran_id and redirects to it", async () => {
    const { next, payment } = await client().create(order);

    expect(next).toStrictEqual({
      kind: "redirect",
      url: `${SANDBOX}/EasyCheckOut/abc`,
    });

    const session = calls[0];

    expect(session?.url).toBe(`${SANDBOX}/gwprocess/v4/api.php`);

    const form = new URLSearchParams(String(session?.init?.body));

    expect(form.get("tran_id")).toBe(payment.id);
    expect(form.get("total_amount")).toBe("1250.00");
    expect(form.get("currency")).toBe("BDT");
    expect(form.get("store_id")).toBe("teststore");
    expect(form.get("ipn_url")).toBe(
      "http://localhost:4000/payment/callback/sslcommerz/ipn"
    );
    expect(form.get("success_url")).toBe(
      "http://localhost:4000/payment/callback/sslcommerz/return/success"
    );
    expect(rows.get(payment.id)?.providerData?.sessionKey).toBe("abc");
  });

  it("uses the live host when SSLCOMMERZ_MODE is live", async () => {
    gateway = () => ({ GatewayPageURL: "https://x/y", status: "SUCCESS" });
    await client({ ...ENV, SSLCOMMERZ_MODE: "live" }).create(order);

    expect(calls[0]?.url).toBe(
      "https://securepay.sslcommerz.com/gwprocess/v4/api.php"
    );
  });

  it("refuses a non-BDT payment and closes the row", async () => {
    await expect(
      client().create({ ...order, currency: "USD" })
    ).rejects.toThrow(
      expect.objectContaining({
        code: "invalid_request",
      })
    );
    expect(calls).toHaveLength(0);
    expect([...rows.values()][0]?.status).toBe("failed");
  });

  it("maps a refused session onto provider_error with the gateway's reason", async () => {
    gateway = () => ({
      failedreason: "Store Credential Error",
      status: "FAILED",
    });

    await expect(client().create(order)).rejects.toThrow(
      expect.objectContaining({
        code: "provider_error",
        message: expect.stringMatching(/Store Credential Error/),
        providerCode: "FAILED",
      })
    );
  });

  it("a validated IPN moves the payment to successful with settled_amount set", async () => {
    const { payment } = await client().create(order);
    const reply = await client().handleCallback(
      "sslcommerz",
      post("ipn", { status: "VALID", tran_id: payment.id, val_id: "VAL1" }),
      "ipn"
    );

    expect(reply).toStrictEqual({ kind: "event" });

    const row = rows.get(payment.id);

    expect(row?.status).toBe("successful");
    expect(row?.settledAmount).toBe(125_000);
    expect(row?.transactionId).toBe("BANK123");
    expect(row?.providerData?.bankTranId).toBe("BANK123");
    expect(row?.providerData?.storeAmount).toBe("1218.75");

    const validation = new URL(calls.at(-1)?.url ?? "");

    expect(validation.pathname).toBe("/validator/api/validationserverAPI.php");
    expect(validation.searchParams.get("val_id")).toBe("VAL1");
  });

  it("ignores a replayed IPN: no second status change, no second event", async () => {
    const { payment } = await client().create(order);
    const ipn = () =>
      post("ipn", { status: "VALID", tran_id: payment.id, val_id: "VAL1" });
    await client().handleCallback("sslcommerz", ipn(), "ipn");
    gatewayWith((p) => validAnswer(p, { status: "VALIDATED" }));
    await client().handleCallback("sslcommerz", ipn(), "ipn");

    expect(rows.get(payment.id)?.status).toBe("successful");
    expect(events.map((e) => [e.fromStatus, e.toStatus])).toStrictEqual([
      [null, "pending"],
      ["pending", "successful"],
    ]);
  });

  for (const [name, fields, answer] of [
    ["a val_id the gateway never issued", { val_id: "FORGED" }, undefined],
    [
      "an amount short of the payment",
      { val_id: "VAL1" },
      { currency_amount: "1249.99" },
    ],
    [
      "a currency other than the payment's",
      { val_id: "VAL1" },
      { currency_type: "USD" },
    ],
    [
      "a tran_id other than the validated one",
      { val_id: "VAL1" },
      { tran_id: "other" },
    ],
  ] as const) {
    it(`fails a tampered IPN with callback_invalid: ${name}`, () =>
      expectTamperedRefused(fields, answer));
  }

  it("fails an IPN naming a payment that is not an sslcommerz one", async () => {
    await expect(
      client().handleCallback(
        "sslcommerz",
        post("ipn", { tran_id: "nope", val_id: "VAL1" }),
        "ipn"
      )
    ).rejects.toThrow(expect.objectContaining({ code: "callback_invalid" }));
  });

  it("keeps the payment pending when the validator is unreachable, and says retry", async () => {
    const { payment } = await client().create(order);
    gateway = () => {
      throw new TypeError("network down");
    };

    await expect(
      client().handleCallback(
        "sslcommerz",
        post("ipn", { tran_id: payment.id, val_id: "VAL1" }),
        "ipn"
      )
    ).rejects.toThrow(
      expect.objectContaining({ code: "provider_error", retryable: true })
    );
    expect(rows.get(payment.id)?.status).toBe("pending");
  });

  it("asks the transaction query on a cancel return, then sends the browser back", async () => {
    const { payment } = await client().create(order);
    gateway = (url) => {
      expect(url.searchParams.get("tran_id")).toBe(payment.id);

      return {
        APIConnect: "DONE",
        element: [{ status: "CANCELLED", tran_id: payment.id }],
      };
    };
    const reply = await client().handleCallback(
      "sslcommerz",
      post("return/cancel", { status: "CANCELLED", tran_id: payment.id }),
      "return/cancel"
    );

    expect(reply).toStrictEqual({ kind: "redirect", url: order.returnUrl });
    expect(rows.get(payment.id)?.status).toBe("cancelled");
  });

  it("does not believe a FAILED IPN the gateway contradicts", async () => {
    const { payment } = await client().create(order);
    gateway = () => ({
      APIConnect: "DONE",
      element: [validAnswer(payment)],
    });
    await client().handleCallback(
      "sslcommerz",
      post("ipn", { status: "FAILED", tran_id: payment.id }),
      "ipn"
    );

    expect(rows.get(payment.id)?.status).toBe("successful");
  });

  it("records a refund through the refund API with the stored bank_tran_id", async () => {
    const { payment } = await client().create(order);
    await client().handleCallback(
      "sslcommerz",
      post("ipn", { tran_id: payment.id, val_id: "VAL1" }),
      "ipn"
    );
    gateway = (url) => {
      expect(url.pathname).toBe(
        "/validator/api/merchantTransIDvalidationAPI.php"
      );
      expect(url.searchParams.get("bank_tran_id")).toBe("BANK123");
      expect(url.searchParams.get("refund_amount")).toBe("500.00");

      return {
        APIConnect: "DONE",
        bank_tran_id: "BANK123",
        refund_ref_id: "REF9",
        status: "success",
      };
    };
    const { refund } = await client().refund(payment.id, {
      amount: 50_000,
      note: "damaged",
    });

    expect(refund.providerRefundId).toBe("REF9");
    expect(refunds).toHaveLength(1);
  });

  it("maps a refused refund onto declined and records nothing", async () => {
    const { payment } = await client().create(order);
    await client().handleCallback(
      "sslcommerz",
      post("ipn", { tran_id: payment.id, val_id: "VAL1" }),
      "ipn"
    );
    gateway = () => ({
      APIConnect: "DONE",
      errorReason: "Already refunded",
      status: "failed",
    });

    await expect(
      client().refund(payment.id, { amount: 50_000 })
    ).rejects.toThrow(
      expect.objectContaining({
        code: "declined",
        message: expect.stringMatching(/Already refunded/),
      })
    );
    expect(refunds).toHaveLength(0);
  });

  it("with PAYMENT_PROVIDER=manual,sslcommerz, card goes to sslcommerz and bkash to manual", async () => {
    const both = definePayment({
      listeners: [],
      providers: [
        manual({
          methods: { bkash: { account: "01712345678", kind: "personal" } },
        }),
        sslcommerz(),
      ],
    }).create({ ...ENV, PAYMENT_PROVIDER: "manual,sslcommerz" });

    const card = await both.create(order);

    expect(card.payment.provider).toBe("sslcommerz");
    expect(card.next.kind).toBe("redirect");

    const bkash = await both.create({
      ...order,
      method: "bkash",
      referenceId: "o_2",
    });

    expect(bkash.payment.provider).toBe("manual");
    expect(bkash.next.kind).toBe("instructions");
  });
});
