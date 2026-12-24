import { invitations, members, organizationRoles } from "@repo/db/schema/teams";
import { testDatabase } from "@repo/db/testing";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import app from "../index";

// Organization boundaries on the Better Auth organization endpoints, against the real test
// database: one organization's owner cannot read, invite into or edit another, a plain
// member cannot manage their own, and `roleLockGuard` refuses the base role names. Fresh
// accounts in every test rather than the seed, because the seed's `member@example.test`
// belongs to two organizations and would pass a membership check it should fail.
//
// In the saasaloy repo this file is named `.vitest.ts`, so `pnpm test:modules`, which runs
// `node --test` over `*.test.ts`, does not collect it. The descriptor renames it.

const database = testDatabase();

const ORIGIN = "http://localhost:3000";
const PASSWORD = "teams-scoping-password";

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
    database.env
  );
}

async function ok<T>(res: Response): Promise<T> {
  const text = await res.text();

  expect({ body: text, status: res.status }).toMatchObject({ status: 200 });

  return JSON.parse(text) as T;
}

/**
 * Better Auth answers a non-member with 400 `MEMBER_NOT_FOUND` and a member without the
 * permission with 403, so a refusal is either. Each test also reads the table, because a
 * status alone would pass a request that wrote its row and then failed.
 */
function expectRefused(res: Response) {
  expect([400, 403]).toContain(res.status);
}

async function signUp(name: string) {
  const res = await send("/auth/sign-up/email", undefined, {
    email: `${name}@teams.test`,
    name,
    password: PASSWORD,
  });
  const { user } = await ok<{ user: { id: string } }>(res);
  const cookie =
    res.headers
      .getSetCookie()
      .find((line) => line.startsWith("client.session_token="))
      ?.split(";")[0] ?? "";
  return { cookie, id: user.id };
}

async function createOrganization(cookie: string, slug: string) {
  const { id } = await ok<{ id: string }>(
    await send("/auth/organization/create", cookie, { name: slug, slug })
  );
  return id;
}

/** Organization A owned by u1 with u3 as a plain member, and B owned by u2. */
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
  return { a, b, u1, u2, u3 };
}

describe("organization boundaries", () => {
  it("refuses a caller with no session", async () => {
    const { a } = await world();
    const res = await send(
      `/auth/organization/list-members?organizationId=${a}`
    );

    expect(res.status).toBe(401);
  });

  it("refuses another organization's owner a read of its members", async () => {
    const { a, u2 } = await world();
    const res = await send(
      `/auth/organization/list-members?organizationId=${a}`,
      u2.cookie
    );

    expect(res.status).toBeGreaterThanOrEqual(400);
    await expect(res.text()).resolves.not.toContain("u1@teams.test");
  });

  it("refuses another organization's owner an active switch into it", async () => {
    const { a, u2 } = await world();
    const res = await send("/auth/organization/set-active", u2.cookie, {
      organizationId: a,
    });

    expect(res.status).toBe(403);
  });

  it("refuses another organization's owner an invitation into it", async () => {
    const { a, u2 } = await world();
    const res = await send("/auth/organization/invite-member", u2.cookie, {
      email: "intruder@teams.test",
      organizationId: a,
      role: "admin",
    });
    expectRefused(res);
    const rows = await database.db
      .select()
      .from(invitations)
      .where(eq(invitations.organizationId, a));

    expect(rows).toStrictEqual([]);
  });

  it("refuses a plain member an invitation and a role change in their own organization", async () => {
    const { a, u3 } = await world();
    const invite = await send("/auth/organization/invite-member", u3.cookie, {
      email: "friend@teams.test",
      organizationId: a,
      role: "member",
    });
    expectRefused(invite);
    const [self] = await database.db
      .select()
      .from(members)
      .where(and(eq(members.organizationId, a), eq(members.userId, u3.id)));
    const promote = await send(
      "/auth/organization/update-member-role",
      u3.cookie,
      { memberId: self?.id, organizationId: a, role: "owner" }
    );
    expectRefused(promote);
    const [after] = await database.db
      .select()
      .from(members)
      .where(eq(members.id, self?.id ?? ""));

    expect(after?.role).toBe("member");

    const rows = await database.db
      .select()
      .from(invitations)
      .where(eq(invitations.organizationId, a));

    expect(rows).toStrictEqual([]);
  });
});

describe("roleLockGuard", () => {
  it.each(["owner", "admin", "member"])(
    "refuses a create-role named %s",
    async (role) => {
      const { a, u1 } = await world();
      const res = await send("/auth/organization/create-role", u1.cookie, {
        organizationId: a,
        permission: { project: ["read"] },
        role,
      });

      expect(res.status).toBe(403);
    }
  );

  it("refuses a delete-role and an update-role of a base role", async () => {
    const { a, u1 } = await world();
    const remove = await send("/auth/organization/delete-role", u1.cookie, {
      organizationId: a,
      roleName: "admin",
    });

    expect(remove.status).toBe(403);

    const update = await send("/auth/organization/update-role", u1.cookie, {
      data: { permission: { project: ["delete"] } },
      organizationId: a,
      roleName: "member",
    });

    expect(update.status).toBe(403);
  });

  it("allows a custom role name in the owner's own organization only", async () => {
    const { a, b, u1 } = await world();
    await ok(
      await send("/auth/organization/create-role", u1.cookie, {
        organizationId: a,
        permission: { project: ["read"] },
        role: "auditor",
      })
    );
    const foreign = await send("/auth/organization/create-role", u1.cookie, {
      organizationId: b,
      permission: { project: ["read"] },
      role: "auditor",
    });

    expect(foreign.status).toBeGreaterThanOrEqual(400);

    const rows = await database.db
      .select()
      .from(organizationRoles)
      .where(eq(organizationRoles.role, "auditor"));

    expect(rows.map((row) => row.organizationId)).toStrictEqual([a]);
  });
});
