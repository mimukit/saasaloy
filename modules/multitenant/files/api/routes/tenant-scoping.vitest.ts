import { users } from "@repo/db/schema/auth";
import { projects } from "@repo/db/schema/projects";
import { members } from "@repo/db/schema/teams";
import { testDatabase } from "@repo/db/testing";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import app from "../index";

// Tenant isolation on the cookie path, against the real test database. Each test builds
// its own world inside its rolled-back transaction: three fresh accounts, `u1` owning
// organization A, `u2` owning organization B, and `u3` a plain `member` of A. Fresh
// accounts rather than the seed, because the seed's `member@example.test` belongs to two
// organizations and its superadmin crosses organizations by design, and either would let
// a missing scope pass unnoticed.
//
// Every assertion here names the other organization's row by id, so a repository that
// drops its `forTenant` filter fails the test rather than returning a longer list that a
// length check would still accept.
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
const PASSWORD = "tenant-scoping-password";

interface Caller {
  cookie?: string;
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
        ...caller.headers,
      },
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    },
    database.env
  );
}

async function json<T>(res: Response, status: number): Promise<T> {
  const text = await res.text();

  expect({ body: text, status: res.status }).toMatchObject({ status });

  return JSON.parse(text) as T;
}

async function signUp(name: string): Promise<{ cookie: string; id: string }> {
  const res = await send(
    "/auth/sign-up/email",
    {},
    { body: { email: `${name}@tenant.test`, name, password: PASSWORD } }
  );
  const body = await json<{ user: { id: string; role: string } }>(res, 200);

  // No sign-up is promoted, the first one included, so every account starts plain.
  expect(body.user.role).toBe("user");

  const cookie =
    res.headers
      .getSetCookie()
      .find((line) => line.startsWith("client.session_token="))
      ?.split(";")[0] ?? "";

  expect(cookie).not.toBe("");

  return { cookie, id: body.user.id };
}

/** Sign an account in on the admin instance, the one a superadmin crosses from. */
async function adminCookie(name: string): Promise<string> {
  const res = await send(
    "/admin/auth/sign-in/email",
    {},
    { body: { email: `${name}@tenant.test`, password: PASSWORD } }
  );

  expect({ body: await res.clone().text(), status: res.status }).toMatchObject({
    status: 200,
  });

  return (
    res.headers
      .getSetCookie()
      .find((line) => line.startsWith("admin.session_token="))
      ?.split(";")[0] ?? ""
  );
}

async function createOrganization(cookie: string, slug: string) {
  const { id } = await json<{ id: string }>(
    await send(
      "/auth/organization/create",
      { cookie },
      { body: { name: slug, slug } }
    ),
    200
  );
  await setActive(cookie, id);
  return id;
}

async function setActive(cookie: string, organizationId: string) {
  await json(
    await send(
      "/auth/organization/set-active",
      { cookie },
      { body: { organizationId } }
    ),
    200
  );
}

async function createProject(cookie: string, name: string): Promise<string> {
  const { project } = await json<{ project: { id: string } }>(
    await send("/projects", { cookie }, { body: { name } }),
    201
  );
  return project.id;
}

async function projectNames(caller: Caller): Promise<string[]> {
  const { projects: rows } = await json<{ projects: { name: string }[] }>(
    await send("/projects", caller),
    200
  );
  return rows.map((row) => row.name).toSorted();
}

/** Two organizations with their own projects, and a plain member in the first. */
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
  await setActive(u3.cookie, a);
  const a1 = await createProject(u1.cookie, "a-one");
  const a2 = await createProject(u1.cookie, "a-two");
  const b1 = await createProject(u2.cookie, "b-one");
  return { a, a1, a2, b, b1, u1, u2, u3 };
}

async function promote(userId: string) {
  // The way an owner makes the first superadmin on a deployed database. The session reads
  // the role from the `users` row on every request, so the cookie needs no new sign-in.
  await database.db
    .update(users)
    .set({ role: "superadmin" })
    .where(eq(users.id, userId));
}

describe("GET /tenant", () => {
  it("refuses a caller with no session", async () => {
    await expect(statusOf(send("/tenant", {}))).resolves.toBe(401);
    await expect(statusOf(send("/projects", {}))).resolves.toBe(401);
  });

  it("refuses a caller in no organization with the fixed message", async () => {
    const { cookie } = await signUp("lonely");
    const body = await json<{ error: { message: string } }>(
      await send("/tenant", { cookie }),
      403
    );

    expect(body.error.message).toBe("no active organization");
    await expect(statusOf(send("/projects", { cookie }))).resolves.toBe(403);
  });

  it("resolves each caller to its own organization, with a principal", async () => {
    const { a, u1, u3 } = await world();
    const owner = await json<{
      organizationId: string;
      principal: { kind: string };
    }>(await send("/tenant", { cookie: u1.cookie }), 200);

    expect(owner.organizationId).toBe(a);
    expect(owner.principal.kind).toBe("member");

    const member = await json<{
      organizationId: string;
      principal: { kind: string; role: string };
    }>(await send("/tenant", { cookie: u3.cookie }), 200);

    expect(member.organizationId).toBe(a);
    expect(member.principal.role).toBe("member");
  });
});

describe("x-organization-id", () => {
  it("refuses the header from a member, with forbidden", async () => {
    const { b, u3 } = await world();
    const body = await json<{ error: { message: string } }>(
      await send("/tenant", {
        cookie: u3.cookie,
        headers: { "x-organization-id": b },
      }),
      403
    );

    expect(body.error.message).toBe("forbidden");
    await expect(
      statusOf(
        send("/projects", {
          cookie: u3.cookie,
          headers: { "x-organization-id": b },
        })
      )
    ).resolves.toBe(403);
  });

  it("refuses the header from an organization's own owner", async () => {
    const { b, u1 } = await world();
    const res = await send("/projects", {
      cookie: u1.cookie,
      headers: { "x-organization-id": b },
    });

    expect(res.status).toBe(403);
  });

  it("refuses the header from a superadmin's client session", async () => {
    const { b, u1 } = await world();
    await promote(u1.id);
    const res = await send("/tenant", {
      cookie: u1.cookie,
      headers: { "x-organization-id": b },
    });

    expect(res.status).toBe(403);
  });

  it("lets a superadmin's admin session cross, and answers 404 for an unknown organization", async () => {
    const { b, u1 } = await world();
    await promote(u1.id);
    const admin: Caller = {
      cookie: await adminCookie("u1"),
      headers: { "x-auth-audience": "admin" },
    };
    const crossed = await json<{ organizationId: string }>(
      await send("/tenant", {
        ...admin,
        headers: { ...admin.headers, "x-organization-id": b },
      }),
      200
    );

    expect(crossed.organizationId).toBe(b);
    await expect(
      projectNames({
        ...admin,
        headers: { ...admin.headers, "x-organization-id": b },
      })
    ).resolves.toStrictEqual(["b-one"]);

    const typo = await json<{ error: { message: string } }>(
      await send("/tenant", {
        ...admin,
        headers: {
          ...admin.headers,
          "x-organization-id": "org_does_not_exist",
        },
      }),
      404
    );

    expect(typo.error.message).toBe("unknown organization");
  });
});

describe("/projects isolation", () => {
  it("lists only the caller's organization's rows", async () => {
    const { u1, u2, u3 } = await world();

    await expect(projectNames({ cookie: u1.cookie })).resolves.toStrictEqual([
      "a-one",
      "a-two",
    ]);
    await expect(projectNames({ cookie: u2.cookie })).resolves.toStrictEqual([
      "b-one",
    ]);
    await expect(projectNames({ cookie: u3.cookie })).resolves.toStrictEqual([
      "a-one",
      "a-two",
    ]);
  });

  it("deletes nothing when an owner names another organization's row", async () => {
    const { b1, u1, u2 } = await world();
    await send(`/projects/${b1}`, { cookie: u1.cookie }, { method: "DELETE" });
    const [row] = await database.db
      .select()
      .from(projects)
      .where(eq(projects.id, b1));

    expect(row?.name).toBe("b-one");
    await expect(projectNames({ cookie: u2.cookie })).resolves.toStrictEqual([
      "b-one",
    ]);
  });

  it("writes a new row into the caller's organization, whatever the body says", async () => {
    const { a, b, u1 } = await world();
    const { project } = await json<{ project: { id: string } }>(
      await send(
        "/projects",
        { cookie: u1.cookie },
        { body: { name: "smuggled", organizationId: b } }
      ),
      201
    );
    const [row] = await database.db
      .select()
      .from(projects)
      .where(eq(projects.id, project.id));

    expect(row?.organizationId).toBe(a);
  });
});

describe("requirePermission on /projects", () => {
  it("refuses a member's delete and create, naming the permission", async () => {
    const { a1, u3 } = await world();
    const denied = await json<{ error: { message: string } }>(
      await send(
        `/projects/${a1}`,
        { cookie: u3.cookie },
        { method: "DELETE" }
      ),
      403
    );

    expect(denied.error.message).toBe("permission required: project:delete");
    await expect(
      statusOf(
        send("/projects", { cookie: u3.cookie }, { body: { name: "no" } })
      )
    ).resolves.toBe(403);

    const [row] = await database.db
      .select()
      .from(projects)
      .where(eq(projects.id, a1));

    expect(row?.name).toBe("a-one");
  });

  it("lets the owner delete its own organization's row", async () => {
    const { a1, u1 } = await world();

    await expect(
      statusOf(
        send(`/projects/${a1}`, { cookie: u1.cookie }, { method: "DELETE" })
      )
    ).resolves.toBe(200);
    await expect(projectNames({ cookie: u1.cookie })).resolves.toStrictEqual([
      "a-two",
    ]);
  });
});
