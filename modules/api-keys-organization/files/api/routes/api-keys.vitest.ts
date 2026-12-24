import { apiKeys } from "@repo/db/schema/api-keys";
import { users } from "@repo/db/schema/auth";
import { projects } from "@repo/db/schema/projects";
import { members } from "@repo/db/schema/teams";
import { testDatabase } from "@repo/db/testing";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import app from "../index";

// Organization-owned keys on the bearer path, against the real test database: a key
// resolves to its own organization and nothing else, carries only the scope it was minted
// with, stops working once revoked or once its creator is banned, and cannot be minted,
// listed or revoked from another organization. Fresh accounts in every test: `u1` owns
// organization A, `u2` owns B, and `u3` is a plain `member` of A.
//
// `/projects` is the scoped route each key calls, because `multitenant`, which this module
// depends on, always ships it.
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
const PASSWORD = "api-key-scoping-password";
const READ = { project: ["read"] };

interface Caller {
  cookie?: string;
  key?: string;
  headers?: Record<string, string>;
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
        ...caller.headers,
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
    { body: { email: `${name}@keys.test`, name, password: PASSWORD } }
  );
  const { user } = await json<{ user: { id: string } }>(res);
  const cookie =
    res.headers
      .getSetCookie()
      .find((line) => line.startsWith("client.session_token="))
      ?.split(";")[0] ?? "";
  return { cookie, id: user.id };
}

async function createOrganization(cookie: string, slug: string) {
  const { id } = await json<{ id: string }>(
    await send(
      "/auth/organization/create",
      { cookie },
      { body: { name: slug, slug } }
    )
  );
  await json(
    await send(
      "/auth/organization/set-active",
      { cookie },
      { body: { organizationId: id } }
    )
  );
  return id;
}

function mint(
  cookie: string,
  organizationId: string,
  scope: Record<string, string[]>
) {
  return send(
    "/auth/api-key/create",
    { cookie },
    { body: { metadata: { scope }, name: "scoping", organizationId } }
  );
}

async function mintKey(
  cookie: string,
  organizationId: string,
  scope: Record<string, string[]> = READ
) {
  return json<{ id: string; key: string }>(
    await mint(cookie, organizationId, scope)
  );
}

async function projectNames(caller: Caller): Promise<string[]> {
  const body = await json<{ projects: { name: string }[] }>(
    await send("/projects", caller)
  );
  return body.projects.map((row) => row.name).toSorted();
}

async function world() {
  const u1 = await signUp("u1");
  const u2 = await signUp("u2");
  const u3 = await signUp("u3");
  const a = await createOrganization(u1.cookie, "org-a");
  const b = await createOrganization(u2.cookie, "org-b");
  await database.db.insert(members).values({
    createdAt: new Date(),
    id: crypto.randomUUID(),
    organizationId: a,
    role: "member",
    userId: u3.id,
  });
  await json(
    await send(
      "/auth/organization/set-active",
      { cookie: u3.cookie },
      { body: { organizationId: a } }
    )
  );
  const b1 = crypto.randomUUID();
  await database.db.insert(projects).values([
    { id: crypto.randomUUID(), name: "a-one", organizationId: a },
    { id: crypto.randomUUID(), name: "a-two", organizationId: a },
    { id: b1, name: "b-one", organizationId: b },
  ]);
  return { a, b, b1, u1, u2, u3 };
}

describe("an organization's key", () => {
  it("returns its plaintext once, and a list never does", async () => {
    const { a, u1 } = await world();
    const minted = await mintKey(u1.cookie, a);

    expect(minted.key).toMatch(/^sk_/);

    const listed = await send(`/auth/api-key/list?organizationId=${a}`, {
      cookie: u1.cookie,
    });
    const text = await listed.text();

    expect({ body: text, status: listed.status }).toMatchObject({
      status: 200,
    });
    expect(text).toContain(minted.id);
    expect(text).not.toContain(minted.key);
  });

  it("stores its hash, its organization and its scope, with no expiry", async () => {
    const { a, u1 } = await world();
    const minted = await mintKey(u1.cookie, a);
    const [row] = await database.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.id, minted.id));

    expect(row?.key).not.toBe(minted.key);
    expect({
      expiresAt: row?.expiresAt ?? null,
      organizationId: row?.organizationId,
      permissions: JSON.parse(String(row?.permissions)) as unknown,
    }).toStrictEqual({ expiresAt: null, organizationId: a, permissions: READ });
  });

  it("resolves to its own organization, as an apiKey principal, and stamps lastRequest", async () => {
    const { a, u1 } = await world();
    const { id, key } = await mintKey(u1.cookie, a);
    const tenant = await json<{
      organizationId: string;
      principal: { keyId: string; kind: string };
    }>(await send("/tenant", { key }));

    expect(tenant.organizationId).toBe(a);
    expect(tenant.principal).toMatchObject({ keyId: id, kind: "apiKey" });

    const [row] = await database.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.id, id));

    expect(row?.lastRequest).not.toBeNull();
  });

  it("refuses x-organization-id beside a bearer", async () => {
    const { a, b, u1 } = await world();
    const { key } = await mintKey(u1.cookie, a);
    const res = await send("/projects", {
      headers: { "x-organization-id": b },
      key,
    });

    expect(res.status).toBe(403);
  });

  it("lists its own organization's rows only, and may not delete with a read scope", async () => {
    const { a, b1, u1 } = await world();
    const { key } = await mintKey(u1.cookie, a);

    await expect(projectNames({ key })).resolves.toStrictEqual([
      "a-one",
      "a-two",
    ]);

    const denied = await json<{ error: { message: string } }>(
      await send(`/projects/${b1}`, { key }, { method: "DELETE" }),
      403
    );

    expect(denied.error.message).toBe("permission required: project:delete");
  });

  it("keeps two organizations apart across interleaved requests", async () => {
    const { a, b, u1, u2 } = await world();
    const { key: keyA } = await mintKey(u1.cookie, a);
    const { key: keyB } = await mintKey(u2.cookie, b);
    const order = [keyA, keyB, keyA, keyB];
    const resolved = await Promise.all(
      order.map(async (key) => {
        const body = await json<{ organizationId: string }>(
          await send("/tenant", { key })
        );
        return body.organizationId;
      })
    );

    expect(resolved).toStrictEqual([a, b, a, b]);
    await expect(projectNames({ key: keyA })).resolves.toStrictEqual([
      "a-one",
      "a-two",
    ]);
    await expect(projectNames({ key: keyB })).resolves.toStrictEqual(["b-one"]);
  });

  it("answers 401 with invalid api key once revoked", async () => {
    const { a, u1 } = await world();
    const { id, key } = await mintKey(u1.cookie, a);
    await json(
      await send(
        "/auth/api-key/delete",
        { cookie: u1.cookie },
        { body: { keyId: id } }
      )
    );
    const body = await json<{ error: { message: string } }>(
      await send("/tenant", { key }),
      401
    );

    expect(body.error.message).toBe("invalid api key");
  });

  it("answers 401 once its creator is banned", async () => {
    const { a, u1 } = await world();
    const { key } = await mintKey(u1.cookie, a);

    await expect(statusOf(send("/projects", { key }))).resolves.toBe(200);

    await database.db
      .update(users)
      .set({ banned: true })
      .where(eq(users.id, u1.id));
    const body = await json<{ error: { message: string } }>(
      await send("/projects", { key }),
      401
    );

    expect(body.error.message).toBe("invalid api key");
  });

  it("answers 401 for a key that does not exist", async () => {
    const res = await send("/projects", { key: "sk_not_a_real_key" });

    expect(res.status).toBe(401);
  });
});

describe("minting and managing keys", () => {
  it("refuses a member a key with a scope their role lacks", async () => {
    const { a, u3 } = await world();
    const res = await mint(u3.cookie, a, { project: ["delete"] });

    expect(res.status).toBe(403);

    const rows = await database.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.organizationId, a));

    expect(rows).toStrictEqual([]);
  });

  it("refuses a caller with no session", async () => {
    const { a } = await world();
    const res = await send(
      "/auth/api-key/create",
      {},
      { body: { metadata: { scope: READ }, name: "x", organizationId: a } }
    );

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);

    const rows = await database.db.select().from(apiKeys);

    expect(rows.filter((row) => row.organizationId === a)).toStrictEqual([]);
  });

  it("refuses another organization's owner a mint, a list and a revoke", async () => {
    const { a, u1, u2 } = await world();
    const mintRes = await mint(u2.cookie, a, READ);

    expect(mintRes.status).toBeGreaterThanOrEqual(400);
    expect(mintRes.status).toBeLessThan(500);

    const { id } = await mintKey(u1.cookie, a);

    const list = await send(`/auth/api-key/list?organizationId=${a}`, {
      cookie: u2.cookie,
    });

    await expect(list.text()).resolves.not.toContain(id);

    const revoke = await send(
      "/auth/api-key/delete",
      { cookie: u2.cookie },
      { body: { keyId: id } }
    );

    expect(revoke.status).toBeGreaterThanOrEqual(400);

    const rows = await database.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.organizationId, a));

    expect(rows.map((row) => row.id)).toStrictEqual([id]);
  });
});
