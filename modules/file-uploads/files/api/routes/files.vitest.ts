import { sessions } from "@repo/db/schema/auth";
import { storageObjects } from "@repo/db/schema/file-uploads";
import { seedId } from "@repo/db/seed/id";
import { testDatabase } from "@repo/db/testing";
import { env as workerEnv } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import app from "../index";

// The scoping `file-uploads` promises, proved through the routes. It runs against the
// test database the database driver prepares, seeded from `packages/db/src/seed/slices/`,
// and under `storage-memory`, so it needs no bucket and no network.
//
// The seed's users belong to no organization, so every request here acts for the
// `default` tenant. That is the case the owner scope exists for: two users who share the
// tenant must still see and act on only their own objects. A public object stays readable
// by its key, by anyone, because that is what public means.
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

const ORIGIN = { origin: "http://localhost:3000" };

/**
 * The Worker's own environment, which the test stand-in reads from `apps/api/.env` and
 * `apiEnv` validates, then this file's database and the storage keys these tests rely on.
 */
function env(): object {
  return {
    ...(workerEnv as object),
    ...database.env,
    STORAGE_PROVIDER: "memory",
    STORAGE_PUBLIC_URL: "http://localhost:4000/files/public",
    STORAGE_URL_SECRET: "test-storage-secret-test-storage-32",
  };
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

  expect(line, "the sign-in sets the client cookie").toBeDefined();

  return (line ?? "").split(";")[0] ?? "";
}

function call(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(
    path,
    {
      ...init,
      headers: {
        "content-type": "application/json",
        cookie,
        ...ORIGIN,
        ...init.headers,
      },
    },
    env()
  );
}

/** Run the three upload steps for `cookie` and return the finished row's id and key. */
async function upload(
  cookie: string,
  visibility: "private" | "public"
): Promise<{ id: string; key: string }> {
  const bytes = "hello world";
  const started = await call("/files/uploads", cookie, {
    body: JSON.stringify({
      contentType: "text/plain",
      filename: "notes.txt",
      size: bytes.length,
      visibility,
    }),
    method: "POST",
  });

  expect(started.status).toBe(201);

  const {
    id,
    key,
    upload: target,
  } = (await started.json()) as {
    id: string;
    key: string;
    upload: { url: string; headers: Record<string, string> };
  };

  const put = await app.request(
    target.url.slice(target.url.indexOf("/storage/")),
    { body: bytes, headers: target.headers, method: "PUT" },
    env()
  );

  expect(put.ok).toBeTruthy();

  const done = await call(`/files/uploads/${id}/complete`, cookie, {
    method: "POST",
  });

  expect(done.status).toBe(200);

  return { id, key };
}

async function listedIds(cookie: string): Promise<string[]> {
  const res = await call("/files", cookie);

  expect(res.status).toBe(200);

  const body = (await res.json()) as { objects: { id: string }[] };
  return body.objects.map((row) => row.id);
}

describe("two users with no organization", () => {
  it("lists only the caller's own objects", async () => {
    const member = await signIn("member@example.test");
    const admin = await signIn("admin@example.test");
    const mine = await upload(member, "private");

    await expect(listedIds(member)).resolves.toStrictEqual([mine.id]);
    await expect(listedIds(admin)).resolves.toStrictEqual([]);
  });

  it("refuses a download link for another user's object", async () => {
    const member = await signIn("member@example.test");
    const admin = await signIn("admin@example.test");
    const mine = await upload(member, "private");

    const res = await call(`/files/${mine.id}/download`, admin);

    expect(res.status).toBe(404);
  });

  it("refuses to delete another user's object, and the object survives", async () => {
    const member = await signIn("member@example.test");
    const admin = await signIn("admin@example.test");
    const mine = await upload(member, "private");

    const res = await call(`/files/${mine.id}`, admin, { method: "DELETE" });

    expect(res.status).toBe(404);
    await expect(listedIds(member)).resolves.toStrictEqual([mine.id]);
  });

  it("refuses to complete another user's upload", async () => {
    const member = await signIn("member@example.test");
    const admin = await signIn("admin@example.test");
    const mine = await upload(member, "private");

    const res = await call(`/files/uploads/${mine.id}/complete`, admin, {
      method: "POST",
    });

    expect(res.status).toBe(404);
  });

  it("still serves a public object by its key, with no session", async () => {
    const member = await signIn("member@example.test");
    const mine = await upload(member, "public");

    const res = await app.request(`/files/public/${mine.key}`, {}, env());

    expect(res.status).toBe(200);
    await expect(res.text()).resolves.toBe("hello world");
  });
});

describe("with no session", () => {
  it("refuses the list, an upload, a download link and a delete", async () => {
    const member = await signIn("member@example.test");
    const mine = await upload(member, "private");
    const anonymous = [
      await call("/files", ""),
      await call("/files/uploads", "", {
        body: JSON.stringify({
          contentType: "text/plain",
          filename: "a.txt",
          size: 1,
          visibility: "private",
        }),
        method: "POST",
      }),
      await call(`/files/${mine.id}/download`, ""),
      await call(`/files/${mine.id}`, "", { method: "DELETE" }),
    ];

    expect(anonymous.map((res) => res.status)).toStrictEqual([
      401, 401, 401, 401,
    ]);
    await expect(listedIds(member)).resolves.toStrictEqual([mine.id]);
  });

  it("does not serve a private object by its key", async () => {
    const member = await signIn("member@example.test");
    const mine = await upload(member, "private");

    const res = await app.request(`/files/public/${mine.key}`, {}, env());

    expect(res.status).toBe(404);
  });
});

describe("two organizations", () => {
  /**
   * Put the caller's session in organization `tenantId`. The column belongs to `auth`, so
   * this needs no organization module, and `resolveTenant` reads nothing else.
   */
  async function activate(cookie: string, tenantId: string) {
    const [, signed = ""] = cookie.split("=");
    const [token] = decodeURIComponent(signed).split(".");
    await database.db
      .update(sessions)
      .set({ activeOrganizationId: tenantId })
      .where(eq(sessions.token, token ?? ""));
  }

  async function objectIn(tenantId: string): Promise<string> {
    const id = crypto.randomUUID();
    await database.db.insert(storageObjects).values({
      contentType: "text/plain",
      id,
      key: `t/${tenantId}/private/${id}/notes.txt`,
      ownerId: "someone-else",
      provider: "memory",
      size: 11,
      status: "ready",
      tenantId,
      visibility: "private",
    });
    return id;
  }

  it("lists, links and deletes only the active organization's objects", async () => {
    const member = await signIn("member@example.test");
    await activate(member, "tenant-a");
    const ours = await objectIn("tenant-a");
    const theirs = await objectIn("tenant-b");

    await expect(listedIds(member)).resolves.toStrictEqual([ours]);
    await expect(
      statusOf(call(`/files/${theirs}/download`, member))
    ).resolves.toBe(404);
    await expect(
      statusOf(call(`/files/${theirs}`, member, { method: "DELETE" }))
    ).resolves.toBe(404);

    const [row] = await database.db
      .select()
      .from(storageObjects)
      .where(eq(storageObjects.id, theirs));

    expect(row?.status).toBe("ready");
  });
});

describe("POST /files/uploads/:id/complete", () => {
  it("answers 409 with the conflict code for an object that is already ready", async () => {
    const member = await signIn("member@example.test");
    const mine = await upload(member, "private");

    const res = await call(`/files/uploads/${mine.id}/complete`, member, {
      method: "POST",
    });

    expect(res.status).toBe(409);

    const body = (await res.json()) as { error: { code: string } };

    expect(body.error.code).toBe("conflict");
  });
});

/** 25 finished private rows for the seeded member, all with one `createdAt`. */
function tiedRows(createdAt?: Date) {
  return Array.from({ length: 25 }, (_, index) => {
    const id = crypto.randomUUID();
    return {
      ...(createdAt === undefined ? {} : { createdAt }),
      contentType: "text/plain",
      id,
      key: `t/default/uploads/${id}/${String(index)}.txt`,
      ownerId: seedId("users", "member"),
      provider: "memory",
      size: 1,
      status: "ready",
      tenantId: "default",
    };
  });
}

async function listPage(
  cookie: string,
  cursor?: string
): Promise<{ objects: { id: string }[]; cursor?: string }> {
  const query =
    cursor === undefined ? "" : `?cursor=${encodeURIComponent(cursor)}`;
  const res = await call(`/files${query}`, cookie);

  expect(res.status).toBe(200);

  return (await res.json()) as { objects: { id: string }[]; cursor?: string };
}

describe("GET /files paging", () => {
  it.each([
    // The column default stamps one statement's rows with one time, in microseconds. The
    // cursor holds whole milliseconds, so the page boundary falls inside that tie.
    ["the database's own `created_at`", undefined],
    ["a `created_at` in whole milliseconds", new Date("2026-02-01T09:00:00Z")],
  ])("walks every row once with %s", async (_label, createdAt) => {
    const member = await signIn("member@example.test");
    const rows = tiedRows(createdAt);
    await database.db.insert(storageObjects).values(rows);

    const first = await listPage(member);

    expect(first.objects).toHaveLength(20);

    const second = await listPage(member, first.cursor ?? "");
    const ids = [...first.objects, ...second.objects].map((row) => row.id);

    expect(second.cursor).toBeUndefined();
    expect(ids.toSorted()).toStrictEqual(rows.map((row) => row.id).toSorted());
  });

  it("orders rows newest first across a page boundary", async () => {
    const member = await signIn("member@example.test");
    const rows = tiedRows().map((row, index) => ({
      ...row,
      createdAt: new Date(Date.UTC(2026, 1, 1, 9, 0, index)),
    }));
    await database.db.insert(storageObjects).values(rows);

    const first = await listPage(member);
    const second = await listPage(member, first.cursor ?? "");

    expect(
      [...first.objects, ...second.objects].map((row) => row.id)
    ).toStrictEqual(rows.map((row) => row.id).toReversed());
  });

  it("answers the first page for a cursor it cannot read", async () => {
    const member = await signIn("member@example.test");
    const mine = await upload(member, "private");
    // `9e20` is a finite number and no date: past the range a JS `Date` holds.
    for (const cursor of ["not-a-cursor", "abc.def", "9e20.x", "1e400.x"]) {
      const page = await listPage(member, cursor);

      expect(page.objects.map((row) => row.id)).toStrictEqual([mine.id]);
    }
  });
});

describe("GET /files", () => {
  it("gives a pending public row no url", async () => {
    const member = await signIn("member@example.test");
    const started = await call("/files/uploads", member, {
      body: JSON.stringify({
        contentType: "image/png",
        filename: "a.png",
        size: 70,
        visibility: "public",
      }),
      method: "POST",
    });

    expect(started.status).toBe(201);

    const res = await call("/files", member);
    const body = (await res.json()) as {
      objects: { status: string; url?: string }[];
    };

    expect(body.objects).toHaveLength(1);
    expect(body.objects[0]?.status).toBe("pending");
    expect(body.objects[0]?.url).toBeUndefined();
  });
});
