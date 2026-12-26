import { requireCaller, requireScope } from "@repo/auth/caller";
import type { AuthDbBindings } from "@repo/auth/server";
import { apiKeys } from "@repo/db/schema/api-keys";
import { users } from "@repo/db/schema/auth";
import { testDatabase } from "@repo/db/testing";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { beforeAll, describe, expect, it } from "vitest";
import app from "../index";

// User-owned keys, against the real test database: a key acts as its owner and nobody
// else, stops working once revoked or once its owner is banned, cannot be listed or
// revoked by another user, and is never issued on the admin instance (ADR 0050). Fresh
// accounts in every test, so no seeded key or seeded ban decides an answer.
//
// The probe route below is this file's own: no route that every project with this module
// ships reads a key, so it adds one that answers with the caller `requireCaller` resolves.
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
const PASSWORD = "user-key-scoping-password";

const probe = new Hono<{ Bindings: AuthDbBindings }>()
  .get("/", async (c) => {
    const caller = await requireCaller(c);
    return c.json({ kind: caller.principal.kind, userId: caller.userId }, 200);
  })
  .delete("/", async (c) => {
    const caller = await requireCaller(c);
    requireScope(caller, { probe: ["delete"] });
    return c.json({ userId: caller.userId }, 200);
  });

interface Caller {
  cookie?: string;
  key?: string;
}

function send(
  path: string,
  caller: Caller,
  init: { body?: unknown; method?: string } = {}
) {
  return app.request(
    path,
    {
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        ...(caller.cookie === undefined ? {} : { cookie: caller.cookie }),
        ...(caller.key === undefined
          ? {}
          : { authorization: `Bearer ${caller.key}` }),
      },
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    },
    database.env
  );
}

async function json<T>(res: Response, status = 200): Promise<T> {
  const text = await res.text();

  expect({ body: text, status: res.status }).toMatchObject({ status });

  return JSON.parse(text) as T;
}

async function signUp(name: string) {
  const res = await send(
    "/auth/sign-up/email",
    {},
    { body: { email: `${name}@user-keys.test`, name, password: PASSWORD } }
  );
  const { user } = await json<{ user: { id: string } }>(res);
  const cookie =
    res.headers
      .getSetCookie()
      .find((line) => line.startsWith("client.session_token="))
      ?.split(";")[0] ?? "";
  return { cookie, id: user.id };
}

async function mintKey(cookie: string) {
  return json<{ id: string; key: string }>(
    await send("/auth/api-key/create", { cookie }, { body: { name: "probe" } })
  );
}

async function keyIds(userId: string): Promise<string[]> {
  const rows = await database.db
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.userId, userId));
  return rows.map((row) => row.id);
}

describe("user-owned keys", () => {
  beforeAll(() => {
    app.route("/test-key-probe", probe);
  });

  describe("a user's key", () => {
    it("acts as its owner, never as another user", async () => {
      const u1 = await signUp("u1");
      const u2 = await signUp("u2");
      const k1 = await mintKey(u1.cookie);
      const k2 = await mintKey(u2.cookie);

      await expect(
        json(await send("/test-key-probe", { key: k1.key }))
      ).resolves.toStrictEqual({ kind: "apiKey", userId: u1.id });
      await expect(
        json(await send("/test-key-probe", { key: k2.key }))
      ).resolves.toStrictEqual({ kind: "apiKey", userId: u2.id });
      await expect(keyIds(u1.id)).resolves.toStrictEqual([k1.id]);
    });

    it("refuses a request with no key and no session", async () => {
      await expect(statusOf(send("/test-key-probe", {}))).resolves.toBe(401);
    });

    it("refuses a scope the key does not hold", async () => {
      const u1 = await signUp("u1");
      const { key } = await mintKey(u1.cookie);

      await expect(
        statusOf(send("/test-key-probe", { key }, { method: "DELETE" }))
      ).resolves.toBe(403);
    });

    it("answers 401 once revoked", async () => {
      const u1 = await signUp("u1");
      const { id, key } = await mintKey(u1.cookie);
      await json(
        await send(
          "/auth/api-key/delete",
          { cookie: u1.cookie },
          { body: { keyId: id } }
        )
      );
      const body = await json<{ error: { message: string } }>(
        await send("/test-key-probe", { key }),
        401
      );

      expect(body.error.message).toBe("invalid api key");
    });

    it("answers 401 once its owner is banned", async () => {
      const u1 = await signUp("u1");
      const { key } = await mintKey(u1.cookie);

      await expect(statusOf(send("/test-key-probe", { key }))).resolves.toBe(
        200
      );

      await database.db
        .update(users)
        .set({ banned: true })
        .where(eq(users.id, u1.id));

      await expect(statusOf(send("/test-key-probe", { key }))).resolves.toBe(
        401
      );
    });

    it("works again once a timed ban has lapsed", async () => {
      const u1 = await signUp("u1");
      const { key } = await mintKey(u1.cookie);
      await database.db
        .update(users)
        .set({ banExpires: new Date(Date.now() - 60_000), banned: true })
        .where(eq(users.id, u1.id));

      await expect(statusOf(send("/test-key-probe", { key }))).resolves.toBe(
        200
      );
    });
  });

  describe("managing keys", () => {
    it("lists only the caller's own keys", async () => {
      const u1 = await signUp("u1");
      const u2 = await signUp("u2");
      const k1 = await mintKey(u1.cookie);
      await mintKey(u2.cookie);
      const res = await send("/auth/api-key/list", { cookie: u2.cookie });
      const text = await res.text();

      expect({ body: text, status: res.status }).toMatchObject({ status: 200 });
      expect(text).not.toContain(k1.id);
    });

    it("refuses to revoke another user's key, and the key keeps working", async () => {
      const u1 = await signUp("u1");
      const u2 = await signUp("u2");
      const k1 = await mintKey(u1.cookie);
      const res = await send(
        "/auth/api-key/delete",
        { cookie: u2.cookie },
        { body: { keyId: k1.id } }
      );

      expect(res.status).toBeGreaterThanOrEqual(400);
      await expect(keyIds(u1.id)).resolves.toStrictEqual([k1.id]);
      await expect(
        statusOf(send("/test-key-probe", { key: k1.key }))
      ).resolves.toBe(200);
    });

    it("refuses a mint with no session", async () => {
      const res = await send(
        "/auth/api-key/create",
        {},
        { body: { name: "anonymous" } }
      );

      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    });

    it("refuses every key endpoint on the admin instance", async () => {
      const u1 = await signUp("u1");
      const res = await send(
        "/admin/auth/api-key/create",
        { cookie: u1.cookie },
        { body: { name: "admin-side", userId: u1.id } }
      );

      expect(res.status).toBe(403);
      await expect(keyIds(u1.id)).resolves.toStrictEqual([]);
    });
  });
});
