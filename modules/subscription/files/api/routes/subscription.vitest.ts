import { env as workerEnv } from "cloudflare:workers";
import { subscriptions } from "@repo/db/schema/subscription";
import type { Db } from "@repo/db/client";
import { testDatabase } from "@repo/db/testing";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import app from "../index";
import { createSubscriptionStore } from "../subscription-store";

// A subscription belongs to one billable subject, against the real test database: a
// signed-in user reads only their own, a cancel from one user never touches another's
// row, and the store matches the subject's type as well as its id. Fresh accounts in
// every test, and each live row is written straight into `subscriptions`, the way the
// event consumer leaves it, so no provider decides an answer.
//
// In the saasaloy repo this file is named `.vitest.ts`, so `pnpm test:modules`, which runs
// `node --test` over `*.test.ts`, does not collect it. The descriptor renames it.

const database = testDatabase();

async function statusOf(
  pending: Promise<Response> | Response
): Promise<number> {
  const res = await pending;
  return res.status;
}

const ORIGIN = "http://localhost:3000";
const PASSWORD = "subscription-scoping-password";

function env(): object {
  return { ...(workerEnv as object), ...database.env };
}

function send(path: string, cookie?: string, body?: unknown) {
  return app.request(
    path,
    {
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        ...(cookie === undefined ? {} : { cookie }),
      },
      method: body === undefined ? "GET" : "POST",
    },
    env()
  );
}

async function signUp(name: string) {
  const res = await send("/auth/sign-up/email", undefined, {
    email: `${name}@subscription.test`,
    name,
    password: PASSWORD,
  });
  const text = await res.text();

  expect({ body: text, status: res.status }).toMatchObject({ status: 200 });

  const { user } = JSON.parse(text) as { user: { id: string } };
  const cookie =
    res.headers
      .getSetCookie()
      .find((line) => line.startsWith("client.session_token="))
      ?.split(";")[0] ?? "";
  return { cookie, id: user.id };
}

async function liveSubscription(userId: string) {
  const id = crypto.randomUUID();
  await database.db.insert(subscriptions).values({
    customerType: "user",
    id,
    plan: "pro",
    providerCustomerId: `cus_${id}`,
    providerSubscriptionId: `sub_${id}`,
    referenceId: userId,
    status: "active",
  });
  return id;
}

async function readOwn(cookie: string) {
  const res = await send("/subscription/subscription", cookie);
  const text = await res.text();

  expect({ body: text, status: res.status }).toMatchObject({ status: 200 });

  return (JSON.parse(text) as { subscription: { plan: string } | null })
    .subscription;
}

describe("a user's subscription", () => {
  it("refuses a caller with no session", async () => {
    await expect(statusOf(send("/subscription/subscription"))).resolves.toBe(
      401
    );
  });

  it("is read by its owner only", async () => {
    const u1 = await signUp("u1");
    const u2 = await signUp("u2");
    await liveSubscription(u1.id);

    await expect(readOwn(u1.cookie)).resolves.toMatchObject({ plan: "pro" });
    await expect(readOwn(u2.cookie)).resolves.toBeNull();
  });

  it("survives another user's cancel untouched", async () => {
    const u1 = await signUp("u1");
    const u2 = await signUp("u2");
    const id = await liveSubscription(u1.id);
    await send("/subscription/cancel", u2.cookie, {});
    const [row] = await database.db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, id));

    expect(row).toMatchObject({
      cancelAtPeriodEnd: false,
      referenceId: u1.id,
      status: "active",
    });
  });
});

describe("the subscription store", () => {
  it("matches the subject's type as well as its id", async () => {
    const u1 = await signUp("u1");
    await liveSubscription(u1.id);
    const store = createSubscriptionStore(database.db as unknown as Db);

    await expect(
      store.latestSubscription({ customerType: "user", referenceId: u1.id })
    ).resolves.toMatchObject({ referenceId: u1.id });
    await expect(
      store.latestSubscription({
        customerType: "organization",
        referenceId: u1.id,
      })
    ).resolves.toBeUndefined();
  });
});
