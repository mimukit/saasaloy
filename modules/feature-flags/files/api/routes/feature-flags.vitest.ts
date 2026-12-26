import { AUDIENCE_HEADER } from "@repo/auth/server";
import { users } from "@repo/db/schema/auth";
import { flags } from "@repo/feature-flags";
import { testDatabase } from "@repo/db/testing";
import { kv } from "@repo/kv";
import type { KvProvider } from "@repo/kv";
import { env as workerEnv } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import app from "../index";

// The admin flag routes against the test database: what each one stores, and who it
// refuses. The published flags go to a kv store this file registers, so the test runs
// whichever `kv-*` module is installed. It writes the first flag the project registers and
// puts nothing back, because each test runs in a transaction that rolls back.
//
// In the saasaloy repo this file is named `.vitest.ts`; the descriptor renames it.

const database = testDatabase();

const TENANT = "route-test-tenant";
const KEY = flags.flags[0]?.key ?? "";

const stored = new Map<string, string>();

const store: KvProvider = {
  delete(_env, key) {
    stored.delete(key);
    return Promise.resolve();
  },
  get: (_env, key) => Promise.resolve(stored.get(key) ?? null),
  list: () => Promise.resolve({ complete: true, keys: [] }),
  minTtlSeconds: 0,
  name: "route-test",
  set(_env, key, value) {
    stored.set(key, value);
    return Promise.resolve();
  },
};

beforeAll(() => {
  kv.providers.push(store);
});

beforeEach(() => {
  stored.clear();
});

afterAll(() => {
  kv.providers.splice(kv.providers.indexOf(store), 1);
});

function env(): object {
  return {
    ...(workerEnv as object),
    ...database.env,
    KV_PROVIDER: "route-test",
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

interface FlagList {
  flags: { enabled: boolean; hasRow: boolean; key: string }[];
  overrides: { enabled: boolean; flagKey: string; tenantId: string }[];
}

async function list(cookie: string): Promise<FlagList> {
  const res = await call("/admin/flags", { cookie });

  expect(res.status).toBe(200);

  return res.json();
}

/** Every route of the file, with a body its validator accepts. */
const ROUTES = [
  ["GET", "/admin/flags", undefined],
  ["GET", `/admin/flags/${KEY}`, undefined],
  ["PUT", `/admin/flags/${KEY}`, { enabled: true }],
  ["PUT", `/admin/flags/${KEY}/tenants/${TENANT}`, { enabled: true }],
  ["DELETE", `/admin/flags/${KEY}/tenants/${TENANT}`, undefined],
] as const;

describe("the admin flag routes", () => {
  it("find a registered flag to test", () => {
    expect(KEY).not.toBe("");
  });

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

  it("store a value, and the list and the read answer it", async () => {
    const cookie = await adminCookie();
    const set = await call(`/admin/flags/${KEY}`, {
      body: { enabled: true },
      cookie,
      method: "PUT",
    });

    expect(set.status).toBe(200);

    const { flags: rows } = await list(cookie);

    expect(rows.find((row) => row.key === KEY)).toMatchObject({
      enabled: true,
      hasRow: true,
    });

    const read = await call(`/admin/flags/${KEY}`, { cookie });

    expect(read.status).toBe(200);
    await expect(read.json()).resolves.toMatchObject({
      flag: { enabled: true, hasRow: true, key: KEY },
    });
  });

  it("set and clear one tenant's override", async () => {
    const cookie = await adminCookie();
    const path = `/admin/flags/${KEY}/tenants/${TENANT}`;
    const own = (listed: FlagList) =>
      listed.overrides.filter((row) => row.tenantId === TENANT);
    const set = await call(path, {
      body: { enabled: true },
      cookie,
      method: "PUT",
    });

    expect(set.status).toBe(200);
    expect(own(await list(cookie))).toMatchObject([
      { enabled: true, flagKey: KEY },
    ]);

    const cleared = await call(path, { cookie, method: "DELETE" });

    expect(cleared.status).toBe(200);
    expect(own(await list(cookie))).toStrictEqual([]);
  });

  it("refuse a body with no value", async () => {
    const cookie = await adminCookie();

    for (const path of [
      `/admin/flags/${KEY}`,
      `/admin/flags/${KEY}/tenants/${TENANT}`,
    ]) {
      const res = await call(path, { body: {}, cookie, method: "PUT" });

      expect(res.status).toBe(400);
      await expect(res.json()).resolves.toMatchObject({
        error: { code: "invalid_input" },
      });
    }
  });

  it("answer 404 for a flag nobody registered", async () => {
    const cookie = await adminCookie();
    const res = await call("/admin/flags/route-test.absent", { cookie });

    expect(res.status).toBe(404);
  });
});
