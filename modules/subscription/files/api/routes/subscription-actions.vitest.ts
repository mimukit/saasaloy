import { testDatabase } from "@repo/db/testing";
import { plans, subscription } from "@repo/subscription";
import type { SubscriptionProvider } from "@repo/subscription";
import { env as workerEnv } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../index";

// The billing actions a signed-in user takes, over a provider this file registers, so the
// test runs whichever `subscription-*` module is installed. Each action works on the
// caller's own subject, so no caller can name another's and there is no 403 case;
// `subscription.test.ts` proves that one user's action leaves another's row alone.
//
// In the saasaloy repo this file is named `.vitest.ts`; the descriptor renames it.

const database = testDatabase();

const APP = "http://localhost:3001/subscription";
// A plan this provider may sell: one with `renewal: "payment"` needs `renewsByPayment`.
const PLAN = plans.findLast((plan) => plan.renewal !== "payment")?.id ?? "";

const at = (step: string) =>
  Promise.resolve({ url: `https://pay.test/${step}` });

const provider: SubscriptionProvider = {
  cancel: () => at("cancel"),
  changePlan: () => at("change-plan"),
  createCheckout: () => at("checkout"),
  createPortal: () => at("portal"),
  listInvoices: () =>
    Promise.resolve([
      {
        amount: 5000,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        currency: "usd",
        id: "in_1",
        status: "paid",
      },
    ]),
  name: "route-test",
  restore: () => at("restore"),
  setQuantity: () => Promise.resolve(),
};

beforeAll(() => {
  subscription.providers.push(provider);
});

afterAll(() => {
  subscription.providers.splice(subscription.providers.indexOf(provider), 1);
});

function send(
  path: string,
  options: { appUrl?: string; body?: unknown; cookie?: string } = {}
) {
  return app.request(
    path,
    {
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
      },
      method: options.body === undefined ? "GET" : "POST",
    },
    {
      ...(workerEnv as object),
      ...database.env,
      SUBSCRIPTION_APP_URL: options.appUrl ?? APP,
      SUBSCRIPTION_PROVIDER: "route-test",
    }
  );
}

async function signUp(): Promise<string> {
  const res = await send("/auth/sign-up/email", {
    body: {
      email: "actions@subscription.test",
      name: "actions",
      password: "subscription-actions-password",
    },
  });

  expect(res.status).toBe(200);

  const line = res.headers
    .getSetCookie()
    .find((header) => header.startsWith("client.session_token="));
  return (line ?? "").split(";")[0] ?? "";
}

const CHOICE = {
  cancelUrl: APP,
  interval: "monthly",
  planId: PLAN,
  successUrl: APP,
};

const ACTIONS = [
  ["/subscription/checkout", CHOICE],
  ["/subscription/change-plan", CHOICE],
  ["/subscription/portal", { returnUrl: APP }],
  ["/subscription/restore", {}],
  ["/subscription/cancel", {}],
] as const;

describe("the billing actions", () => {
  it.each(ACTIONS)("%s refuses a caller with no session", async (...row) => {
    const [path, body] = row;
    const res = await send(path, { body });

    expect(res.status).toBe(401);
  });

  it.each(ACTIONS)("%s answers the provider's URL", async (...row) => {
    const [path, body] = row;
    const res = await send(path, { body, cookie: await signUp() });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toStrictEqual({
      url: path.replace("/subscription/", "https://pay.test/"),
    });
  });

  // The generated `.env` holds `SUBSCRIPTION_APP_URL=`, and a Worker reads that as "".
  it("falls back to the local page while SUBSCRIPTION_APP_URL is blank", async () => {
    const cookie = await signUp();
    const res = await send("/subscription/checkout", {
      appUrl: "",
      body: CHOICE,
      cookie,
    });

    expect(res.status).toBe(200);
  });

  it.each([
    ["/subscription/checkout", { ...CHOICE, interval: "weekly" }],
    ["/subscription/checkout", { ...CHOICE, planId: "" }],
    ["/subscription/change-plan", { ...CHOICE, planId: "" }],
    ["/subscription/portal", {}],
  ])("%s refuses a bad body", async (path, body) => {
    const res = await send(path, { body, cookie: await signUp() });

    expect(res.status).toBe(400);
  });

  it.each([
    ["/subscription/checkout", { ...CHOICE, successUrl: "https://evil.test" }],
    [
      "/subscription/change-plan",
      { ...CHOICE, cancelUrl: "https://evil.test" },
    ],
    ["/subscription/portal", { returnUrl: "https://evil.test" }],
  ])("%s refuses to send the browser to another site", async (path, body) => {
    const res = await send(path, { body, cookie: await signUp() });

    expect(res.status).toBe(400);
  });
});

describe("GET /subscription/invoices", () => {
  it("refuses a caller with no session, and lists the provider's invoices", async () => {
    const refused = await send("/subscription/invoices");

    expect(refused.status).toBe(401);

    const res = await send("/subscription/invoices", {
      cookie: await signUp(),
    });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      invoices: [{ amount: 5000, id: "in_1" }],
    });
  });
});
