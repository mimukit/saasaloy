import { AUDIENCE_HEADER } from "@repo/auth/server";
import { users } from "@repo/db/schema/auth";
import { payments } from "@repo/db/schema/payment";
import { testDatabase } from "@repo/db/testing";
import { payment } from "@repo/payment";
import type { PaymentProvider } from "@repo/payment";
import { env as workerEnv } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../index";

// The staff payment routes against the test database: the queue, the review and the
// refund, and who each one refuses. The payments belong to a provider this file
// registers, so the test runs whichever `payment-*` module is installed.
//
// In the saasaloy repo this file is named `.vitest.ts`; the descriptor renames it.

const database = testDatabase();

const PROVIDER = "route-test";

const provider: PaymentProvider = {
  confirm: () => Promise.resolve({ settledAmount: 5000 }),
  create: () => Promise.reject(new Error("no test creates a payment")),
  methods: () => [],
  name: PROVIDER,
  refund: () => Promise.resolve({ providerRefundId: "refund_1" }),
  reject: () => Promise.resolve(),
};

beforeAll(() => {
  payment.providers.push(provider);
});

afterAll(() => {
  payment.providers.splice(payment.providers.indexOf(provider), 1);
});

function env(): object {
  return {
    ...(workerEnv as object),
    ...database.env,
    PAYMENT_PROVIDER: PROVIDER,
  };
}

const ORIGIN = { origin: "http://localhost:3000" };

/** Sign the seeded admin in on the admin instance and return the session cookie pair. */
async function adminCookie(): Promise<string> {
  const res = await app.request(
    "/admin/auth/sign-in/email",
    {
      body: JSON.stringify({
        email: "admin@example.test",
        password: "saasaloy-dev-password",
      }),
      headers: { "content-type": "application/json", ...ORIGIN },
      method: "POST",
    },
    env()
  );

  expect(res.status).toBe(200);

  const line = res.headers
    .getSetCookie()
    .find((header) => header.startsWith("admin.session_token="));

  expect(line, "the sign-in sets the admin cookie").toBeDefined();

  return (line ?? "").split(";")[0] ?? "";
}

function call(
  path: string,
  options: { body?: unknown; cookie?: string; method?: string } = {}
) {
  return app.request(
    path,
    {
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
      headers: {
        [AUDIENCE_HEADER]: "admin",
        "content-type": "application/json",
        ...ORIGIN,
        ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
      },
      method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    },
    env()
  );
}

/** Take the admin role away. The session stays, so a gate that only wants one lets it in. */
async function demote(): Promise<void> {
  await database.db
    .update(users)
    .set({ role: "user" })
    .where(eq(users.email, "admin@example.test"));
}

/** One payment of 50.00 BDT, which references no order, so no app's listener acts on it. */
async function pay(status: "submitted" | "successful"): Promise<string> {
  const id = crypto.randomUUID();
  await database.db.insert(payments).values({
    amount: 5000,
    currency: "BDT",
    id,
    method: "bank",
    provider: PROVIDER,
    referenceId: id,
    referenceType: "route-test",
    settledAmount: status === "successful" ? 5000 : null,
    status,
  });
  return id;
}

interface Detail {
  payment: { id: string; refundedAmount: number; status: string };
}

async function reviewCount(cookie: string): Promise<number> {
  const res = await call("/admin/payment/review-count", { cookie });

  expect(res.status).toBe(200);

  const { count } = await res.json<{ count: number }>();
  return count;
}

/** Every route of the file, with a body its validator accepts. */
const ROUTES = [
  ["GET", "/admin/payment/payments", undefined],
  ["GET", "/admin/payment/review-count", undefined],
  ["GET", "/admin/payment/payments/absent", undefined],
  ["POST", "/admin/payment/payments/absent/review", { action: "confirm" }],
  ["POST", "/admin/payment/payments/absent/refunds", { amount: 1 }],
] as const;

describe("the staff payment routes", () => {
  it.each(ROUTES)("%s %s refuses a caller with no session", async (...row) => {
    const [method, path, body] = row;
    const res = await call(path, { body, method });

    expect(res.status).toBe(401);
  });

  it.each(ROUTES)("%s %s refuses a caller who is no admin", async (...row) => {
    const [method, path, body] = row;
    const cookie = await adminCookie();
    await demote();
    const res = await call(path, { body, cookie, method });

    expect(res.status).toBe(403);
  });

  it("list and count a submitted payment, and confirm it", async () => {
    const cookie = await adminCookie();
    const before = await reviewCount(cookie);
    const id = await pay("submitted");

    await expect(reviewCount(cookie)).resolves.toBe(before + 1);

    const listed = await call("/admin/payment/payments?status=submitted", {
      cookie,
    });

    expect(listed.status).toBe(200);

    const { payments: rows } = await listed.json<{
      payments: { id: string }[];
    }>();

    expect(rows.map((row) => row.id)).toContain(id);

    const review = await call(`/admin/payment/payments/${id}/review`, {
      body: { action: "confirm" },
      cookie,
    });

    expect(review.status).toBe(200);
    await expect(review.json<Detail>()).resolves.toMatchObject({
      payment: { id, status: "successful" },
    });
    await expect(reviewCount(cookie)).resolves.toBe(before);
  });

  it("refund part of a payment, and refuse more than is left", async () => {
    const cookie = await adminCookie();
    const id = await pay("successful");
    const refund = await call(`/admin/payment/payments/${id}/refunds`, {
      body: { amount: 2000 },
      cookie,
    });

    expect(refund.status).toBe(200);

    const over = await call(`/admin/payment/payments/${id}/refunds`, {
      body: { amount: 3001 },
      cookie,
    });

    expect(over.status).toBeGreaterThanOrEqual(400);

    const read = await call(`/admin/payment/payments/${id}`, { cookie });

    expect(read.status).toBe(200);
    await expect(read.json<Detail>()).resolves.toMatchObject({
      payment: { id, refundedAmount: 2000 },
    });
  });

  it("refuse a bad filter, a rejection with no reason and a refund of nothing", async () => {
    const cookie = await adminCookie();
    const id = await pay("submitted");
    const refused = await Promise.all([
      call("/admin/payment/payments?status=lost", { cookie }),
      call(`/admin/payment/payments/${id}/review`, {
        body: { action: "reject" },
        cookie,
      }),
      call(`/admin/payment/payments/${id}/refunds`, {
        body: { amount: 0 },
        cookie,
      }),
    ]);

    expect(refused.map((res) => res.status)).toStrictEqual([400, 400, 400]);
  });

  it("answer 404 for a payment that does not exist", async () => {
    const cookie = await adminCookie();
    const res = await call("/admin/payment/payments/absent", { cookie });

    expect(res.status).toBe(404);
  });
});
