import { withDb } from "@repo/db/client";
import { pushDevices } from "@repo/db/schema/push-devices";
import { seedId } from "@repo/db/seed/id";
import { testDatabase } from "@repo/db/testing";
import { push as registry } from "@repo/push";
import { env as workerEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import app from "../index";

// Who owns a phone, proved through the routes with real sign-ins.
//
// In the saasaloy repo this file is named `.vitest.ts`, so `pnpm test:modules` does not
// collect it. The descriptor renames it.

const database = testDatabase();

const ORIGIN = { origin: "http://localhost:3000" };
const MEMBER = "member@example.test";
const ADMIN = "admin@example.test";

// Any provider the project has installed.
const PUSH_PROVIDER = registry.providers[0]?.name ?? "";

function env(): object {
  return { ...(workerEnv as object), ...database.env, PUSH_PROVIDER };
}

/** Sign a seeded user in as a client and return the session cookie pair. */
async function signIn(email: string): Promise<string> {
  const res = await app.request(
    "/auth/sign-in/email",
    {
      body: JSON.stringify({ email, password: "saasaloy-dev-password" }),
      headers: { "content-type": "application/json", ...ORIGIN },
      method: "POST",
    },
    env()
  );

  expect(res.status).toBe(200);

  const line = res.headers
    .getSetCookie()
    .find((header) => header.startsWith("client.session_token="));
  return (line ?? "").split(";")[0] ?? "";
}

function call(path: string, method: string, cookie = "", body?: object) {
  return app.request(
    path,
    {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { "content-type": "application/json", cookie, ...ORIGIN },
      method,
    },
    env()
  );
}

async function register(cookie: string, token: string): Promise<string> {
  const res = await call("/push/devices", "POST", cookie, {
    platform: "android",
    token,
  });

  expect(res.status).toBe(200);

  return ((await res.json()) as { id: string }).id;
}

function rows() {
  return withDb(
    {
      env: database.env,
      executionCtx: {
        waitUntil: () => {
          // A test has no request to keep alive.
        },
      },
    },
    (db) =>
      db
        .select({ token: pushDevices.token, userId: pushDevices.userId })
        .from(pushDevices)
  );
}

const member = seedId("users", "member");
const admin = seedId("users", "admin");

describe("POST /push/devices", () => {
  it("answers 401 with no session and writes nothing", async () => {
    const res = await call("/push/devices", "POST", "", {
      platform: "android",
      token: "t1",
    });

    expect(res.status).toBe(401);
    await expect(rows()).resolves.toStrictEqual([]);
  });

  it("answers 400 for a platform it does not know", async () => {
    const res = await call("/push/devices", "POST", await signIn(MEMBER), {
      platform: "web",
      token: "t1",
    });

    expect(res.status).toBe(400);
  });

  it("keeps one row and one id across launches", async () => {
    const cookie = await signIn(MEMBER);
    const first = await register(cookie, "t1");
    const second = await register(cookie, "t1");

    expect(second).toBe(first);
    await expect(rows()).resolves.toHaveLength(1);
  });

  it("moves the phone to the user who signed in last", async () => {
    await register(await signIn(MEMBER), "t1");
    await register(await signIn(ADMIN), "t1");

    await expect(rows()).resolves.toStrictEqual([
      { token: "t1", userId: admin },
    ]);
  });
});

describe("sign-out", () => {
  it("deletes this phone's row, and keeps the user's other phone", async () => {
    const phone = await signIn(MEMBER);
    await register(phone, "phone");
    await register(await signIn(MEMBER), "tablet");
    const res = await call("/auth/sign-out", "POST", phone, {});

    expect(res.status).toBe(200);
    await expect(rows()).resolves.toStrictEqual([
      { token: "tablet", userId: member },
    ]);
  });
});

describe("DELETE /push/devices/:id", () => {
  it("deletes the row with no session, and answers the same the second time", async () => {
    const id = await register(await signIn(MEMBER), "t1");
    const first = await call(`/push/devices/${id}`, "DELETE");
    const second = await call(`/push/devices/${id}`, "DELETE");

    expect([first.status, second.status]).toStrictEqual([200, 200]);
    await expect(rows()).resolves.toStrictEqual([]);
  });

  it("does not let the last user's id delete the new user's row", async () => {
    const old = await register(await signIn(MEMBER), "t1");
    await register(await signIn(ADMIN), "t1");
    await call(`/push/devices/${old}`, "DELETE");

    await expect(rows()).resolves.toStrictEqual([
      { token: "t1", userId: admin },
    ]);
  });

  it("answers 400 for an id that is not a UUID", async () => {
    const res = await call("/push/devices/t1", "DELETE");

    expect(res.status).toBe(400);
  });
});
