import { payments } from "@repo/db/schema/payment";
import { testDatabase } from "@repo/db/testing";
import { payment, PaymentError } from "@repo/payment";
import type { PaymentProvider } from "@repo/payment";
import { env as workerEnv } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../index";

// The callback a payment provider sends the browser or its server notice to, over a
// provider this file registers. The provider's own check of the request is the only
// credential, so the route has no 401 and no 403 case.
//
// In the saasaloy repo this file is named `.vitest.ts`; the descriptor renames it.

const database = testDatabase();

const PROVIDER = "route-test";
const RETURN_URL = "http://localhost:3000/orders/route-test";

const provider: PaymentProvider = {
  create: () => Promise.reject(new Error("no test creates a payment")),
  handleCallback(_env, request, path) {
    const id = new URL(request.url).searchParams.get("payment") ?? "";
    if (path === "return") {
      return Promise.resolve({
        kind: "redirect",
        outcome: { paymentId: id, settledAmount: 5000, status: "successful" },
        url: RETURN_URL,
      });
    }
    if (path === "notice") {
      return Promise.resolve({ kind: "ignored" });
    }
    return Promise.reject(
      new PaymentError("callback_invalid", "the signature does not match")
    );
  },
  methods: () => [],
  name: PROVIDER,
  refund: () => Promise.resolve({}),
};

beforeAll(() => {
  payment.providers.push(provider);
});

afterAll(() => {
  payment.providers.splice(payment.providers.indexOf(provider), 1);
});

function callBack(name: string, path: string, method: "GET" | "POST" = "GET") {
  return app.request(
    `/payment/callback/${name}/${path}`,
    { method },
    {
      ...(workerEnv as object),
      ...database.env,
      PAYMENT_PROVIDER: PROVIDER,
    }
  );
}

async function pending(): Promise<string> {
  const id = crypto.randomUUID();
  await database.db.insert(payments).values({
    amount: 5000,
    currency: "BDT",
    id,
    method: "card",
    provider: PROVIDER,
    referenceId: id,
    referenceType: "route-test",
    status: "pending",
  });
  return id;
}

async function statusOf(id: string): Promise<string | undefined> {
  const [row] = await database.db
    .select({ status: payments.status })
    .from(payments)
    .where(eq(payments.id, id));
  return row?.status;
}

describe("the payment callback", () => {
  it("settles the payment and sends the browser back", async () => {
    const id = await pending();
    const res = await callBack(PROVIDER, `return?payment=${id}`);

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(RETURN_URL);
    await expect(statusOf(id)).resolves.toBe("successful");
  });

  it("answers 204 to a server notice that changes nothing", async () => {
    const id = await pending();
    const res = await callBack(PROVIDER, `notice?payment=${id}`, "POST");

    expect(res.status).toBe(204);
    await expect(statusOf(id)).resolves.toBe("pending");
  });

  it("answers 400 to a request the provider refuses, and moves nothing", async () => {
    const id = await pending();
    const res = await callBack(PROVIDER, `forged?payment=${id}`, "POST");

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "callback_invalid" },
    });
    await expect(statusOf(id)).resolves.toBe("pending");
  });

  it("refuses a provider the project does not install", async () => {
    const res = await callBack("route-test-absent", "return");

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });
});
