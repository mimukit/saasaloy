import { subscriptions } from "@repo/db/schema/subscription";
import { testDatabase } from "@repo/db/testing";
import { payment } from "@repo/payment";
import type { PaymentProvider } from "@repo/payment";
import { plans, subscription } from "@repo/subscription";
import type { Plan, SubscriptionProvider } from "@repo/subscription";
import { env as workerEnv } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../index";

// `POST /subscription/renew` and `/renew/submit`. The caller names no subscription, so there
// is no 403 case: another user's renewal is a 404. The file registers its own plan and
// providers, so it passes whatever the project sells and however it takes payments.
//
// In the saasaloy repo this file is named `.vitest.ts`; the descriptor renames it.

const database = testDatabase();

const APP = "http://localhost:3001/subscription";
const NAME = "renew-route-test";
const DAY = 24 * 60 * 60 * 1000;

const plan: Plan = {
  features: {},
  id: NAME,
  isDefault: false,
  limits: {},
  name: "Renew route test",
  price: { monthly: { amount: 49_900, currency: "BDT" } },
  providerIds: {},
  renewal: "payment",
};

const nothing = () => Promise.resolve({ url: APP });
const seller: SubscriptionProvider = {
  cancel: nothing,
  changePlan: nothing,
  createCheckout: nothing,
  createPortal: nothing,
  listInvoices: () => Promise.resolve([]),
  name: NAME,
  renewsByPayment: true,
  restore: nothing,
  setQuantity: () => Promise.resolve(),
};

const wallet: PaymentProvider = {
  create: () =>
    Promise.resolve({
      instructions: { fields: [{ id: "transactionId", label: "ID" }] },
      kind: "instructions",
    }),
  methods: () => [{ available: true, id: "wallet", label: "Wallet" }],
  name: NAME,
  refund: () => Promise.resolve({}),
  submit: (_env, _payment, { transactionId = "" }) =>
    Promise.resolve({
      transactionId,
      transactionIdNormalized: transactionId.toUpperCase(),
    }),
};

beforeAll(() => {
  plans.push(plan);
  subscription.providers.push(seller);
  payment.providers.push(wallet);
});

afterAll(() => {
  plans.splice(plans.indexOf(plan), 1);
  subscription.providers.splice(subscription.providers.indexOf(seller), 1);
  payment.providers.splice(payment.providers.indexOf(wallet), 1);
});

function send(
  path: string,
  body?: unknown,
  cookie?: string,
  appUrl: string = APP
) {
  return app.request(
    path,
    {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        ...(cookie === undefined ? {} : { cookie }),
      },
      method: body === undefined ? "GET" : "POST",
    },
    {
      ...(workerEnv as object),
      ...database.env,
      PAYMENT_PROVIDER: NAME,
      SUBSCRIPTION_APP_URL: appUrl,
      SUBSCRIPTION_PROVIDER: NAME,
    }
  );
}

async function signUp(name: string) {
  const res = await send("/auth/sign-up/email", {
    email: `${name}@renew.test`,
    name,
    password: "subscription-renew-password",
  });

  expect(res.status).toBe(200);

  const { user } = await res.json<{ user: { id: string } }>();
  const line = res.headers
    .getSetCookie()
    .find((header) => header.startsWith("client.session_token="));
  return { cookie: (line ?? "").split(";")[0] ?? "", id: user.id };
}

/** A signed-in user whose period ends in `inDays`. */
async function subscriber(name: string, inDays = 3) {
  const user = await signUp(name);
  await database.db.insert(subscriptions).values({
    billingInterval: "month",
    id: crypto.randomUUID(),
    periodEnd: new Date(Date.now() + inDays * DAY),
    plan: NAME,
    provider: NAME,
    providerCustomerId: `cus_${user.id}`,
    providerSubscriptionId: `sub_${user.id}`,
    referenceId: user.id,
    status: "active",
  });
  return user.cookie;
}

const RENEW = { method: "wallet", returnUrl: APP };

async function renew(cookie: string) {
  const res = await send("/subscription/renew", RENEW, cookie);

  expect(res.status).toBe(200);

  return await res.json<{ next: { kind: string }; renewalId: string }>();
}

const submission = (renewalId: string) => ({ renewalId, transactionId: "tx1" });

describe("POST /subscription/renew", () => {
  it("refuses a caller with no session", async () => {
    const res = await send("/subscription/renew", RENEW);

    expect(res.status).toBe(401);
  });

  it("opens one payment, and hands the same one back", async () => {
    const cookie = await subscriber("again");
    const first = await renew(cookie);

    expect(first.next.kind).toBe("instructions");
    await expect(renew(cookie)).resolves.toStrictEqual(first);
  });

  // The generated `.env` holds `SUBSCRIPTION_APP_URL=`, and a Worker reads that as "".
  it("falls back to the local page while SUBSCRIPTION_APP_URL is blank", async () => {
    const cookie = await subscriber("blank");
    const res = await send("/subscription/renew", RENEW, cookie, "");

    expect(res.status).toBe(200);
  });

  it("answers 404 to a caller with no subscription", async () => {
    const { cookie } = await signUp("nobody");
    const res = await send("/subscription/renew", RENEW, cookie);

    expect(res.status).toBe(404);
  });

  it.each([
    ["no method", { returnUrl: APP }],
    ["an unknown method", { ...RENEW, method: "barter" }],
    ["another site", { ...RENEW, returnUrl: "https://evil.test" }],
    ["a body that is no object", []],
  ])("refuses %s", async (_what, body) => {
    const cookie = await subscriber("bad");
    const res = await send("/subscription/renew", body, cookie);

    expect(res.status).toBe(400);
  });

  it("refuses a period that has long to run", async () => {
    const cookie = await subscriber("early", 300);
    const res = await send("/subscription/renew", RENEW, cookie);

    expect(res.status).toBe(400);
  });
});

describe("POST /subscription/renew/submit", () => {
  it("refuses a caller with no session", async () => {
    const res = await send("/subscription/renew/submit", submission("any"));

    expect(res.status).toBe(401);
  });

  it("sends the payment to staff once, and holds the renewal", async () => {
    const cookie = await subscriber("payer");
    const { renewalId } = await renew(cookie);
    const submit = "/subscription/renew/submit";
    const sent = await send(submit, submission(renewalId), cookie);
    const again = await send(submit, submission(renewalId), cookie);
    const another = await send("/subscription/renew", RENEW, cookie);

    expect([sent.status, again.status, another.status]).toStrictEqual([
      200, 409, 409,
    ]);

    const res = await send("/subscription/subscription", undefined, cookie);

    await expect(res.json()).resolves.toMatchObject({
      renewal: { canRenew: false, open: { id: renewalId, status: "review" } },
    });
  });

  it("answers 404 for another user's renewal", async () => {
    const { renewalId } = await renew(await subscriber("owner"));
    const other = await subscriber("other");
    const res = await send(
      "/subscription/renew/submit",
      submission(renewalId),
      other
    );

    expect(res.status).toBe(404);
  });

  it("refuses a body with no renewal", async () => {
    const cookie = await subscriber("empty");
    const res = await send("/subscription/renew/submit", {}, cookie);

    expect(res.status).toBe(400);
  });
});
