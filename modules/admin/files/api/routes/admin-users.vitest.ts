import { AUDIENCE_HEADER } from "@repo/auth/server";
import { users } from "@repo/db/schema/auth";
import { testDatabase } from "@repo/db/testing";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import app from "../index";

// `GET /admin/users` and its query, on the seeded accounts. The overview asks for
// `?limit=5&sortBy=createdAt&sortDirection=desc` and renders the answer in order, so the
// sort and the cap are the api's promise, not the screen's.
//
// In the saasaloy repo this file is named `.vitest.ts`, so `pnpm test:modules`, which runs
// `node --test` over `*.test.ts`, does not collect it. The descriptor renames it.

const PASSWORD = "saasaloy-dev-password";

const database = testDatabase();

const ORIGIN = { origin: "http://localhost:3000" };

/** Sign the seeded superadmin in on `/admin/auth` and return the session cookie pair. */
async function adminCookie(): Promise<string> {
  const res = await app.request(
    "/admin/auth/sign-in/email",
    {
      body: JSON.stringify({
        email: "superadmin@example.test",
        password: PASSWORD,
      }),
      headers: { "content-type": "application/json", ...ORIGIN },
      method: "POST",
    },
    database.env
  );

  expect(res.status).toBe(200);

  const name = "admin.session_token";
  const line = res.headers
    .getSetCookie()
    .find((header) => header.startsWith(`${name}=`));
  return `${name}=${(line ?? "").slice(name.length + 1).split(";")[0] ?? ""}`;
}

function list(query: string, cookie: string) {
  return app.request(
    `/admin/users${query}`,
    { headers: { [AUDIENCE_HEADER]: "admin", cookie, ...ORIGIN } },
    database.env
  );
}

interface UsersBody {
  users: { id: string; createdAt: string; name: string }[];
  total: number;
}

describe("GET /admin/users", () => {
  it("answers every account up to 100 and the total with no query", async () => {
    const res = await list("", await adminCookie());

    expect(res.status).toBe(200);

    const body = (await res.json()) as UsersBody;

    expect(body.users).toHaveLength(Math.min(body.total, 100));
    expect(body.total).toBeGreaterThanOrEqual(3);
  });

  it("answers the newest accounts first, capped by limit, with the full total", async () => {
    const cookie = await adminCookie();
    const allRes = await list("", cookie);
    const all = (await allRes.json()) as UsersBody;

    const res = await list(
      "?limit=2&sortBy=createdAt&sortDirection=desc",
      cookie
    );

    expect(res.status).toBe(200);

    const body = (await res.json()) as UsersBody;

    expect(body.total).toBe(all.total);
    expect(body.users).toHaveLength(2);

    const newest = all.users
      .map((user) => user.createdAt)
      .toSorted()
      .toReversed()
      .slice(0, 2);

    expect(body.users.map((user) => user.createdAt)).toStrictEqual(newest);
  });

  it.each([
    "?limit=0",
    "?limit=101",
    "?limit=two",
    "?sortBy=email",
    "?sortBy=name&sortDirection=up",
  ])("refuses %s with 400", async (query) => {
    const res = await list(query, await adminCookie());

    expect(res.status).toBe(400);

    const body = (await res.json()) as { error: { code: string } };

    expect(body.error.code).toBe("invalid_request");
  });
});

interface SearchBody {
  results: { id: string; title: string; subtitle?: string; to: string }[];
}

function search(query: string, cookie?: string) {
  return app.request(
    `/admin/users/search${query}`,
    {
      headers: {
        [AUDIENCE_HEADER]: "admin",
        ...(cookie === undefined ? {} : { cookie }),
        ...ORIGIN,
      },
    },
    database.env
  );
}

/** Two users whose names differ only where one holds a literal `%`. */
async function percentUsers() {
  const now = new Date();
  await database.db.insert(users).values([
    {
      createdAt: now,
      email: "percent-club@example.test",
      emailVerified: true,
      id: "search-percent",
      name: "Club 50% Off",
      updatedAt: now,
    },
    {
      createdAt: now,
      email: "plain-club@example.test",
      emailVerified: true,
      id: "search-plain",
      name: "Club 500 Off",
      updatedAt: now,
    },
  ]);
}

describe("GET /admin/users/search", () => {
  it("answers the matching users as palette results that open the user", async () => {
    const res = await search("?q=SUPERADMIN%40example", await adminCookie());

    expect(res.status).toBe(200);

    const body = (await res.json()) as SearchBody;
    const [found] = await database.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(eq(users.email, "superadmin@example.test"));

    expect(body.results).toStrictEqual([
      {
        id: found?.id,
        title: found?.name || "superadmin@example.test",
        subtitle: "superadmin@example.test",
        to: `/users?user=${encodeURIComponent(found?.id ?? "")}`,
      },
    ]);
  });

  it("caps the answer at limit, 5 by default", async () => {
    const cookie = await adminCookie();
    const results = async (query: string) => {
      const res = await search(query, cookie);
      const body = (await res.json()) as SearchBody;
      return body;
    };
    const all = await results("?q=%40&limit=10");
    const capped = await results("?q=%40&limit=2");
    const plain = await results("?q=%40");

    expect(all.results.length).toBeGreaterThanOrEqual(3);
    expect(capped.results).toHaveLength(2);
    expect(plain.results).toHaveLength(Math.min(all.results.length, 5));
  });

  it("shows a phone sign-up by its phone, and finds it by that text", async () => {
    const now = new Date();
    await database.db.insert(users).values({
      createdAt: now,
      email: "12025550777@phone.invalid",
      emailVerified: false,
      id: "search-phone",
      name: "Phone Shopper",
      updatedAt: now,
    });
    const cookie = await adminCookie();
    const answers = await Promise.all(
      ["Phone Shopper", "+12025550777", "+1202555", "12025550777"].map(
        async (text) => {
          const res = await search(`?q=${encodeURIComponent(text)}`, cookie);
          return (await res.json()) as SearchBody;
        }
      )
    );

    for (const body of answers) {
      expect(body.results).toContainEqual({
        id: "search-phone",
        title: "Phone Shopper",
        subtitle: "+12025550777",
        to: "/users?user=search-phone",
      });
    }
  });

  it("matches a typed % only as a literal %", async () => {
    await percentUsers();
    const res = await search("?q=%25", await adminCookie());

    expect(res.status).toBe(200);

    const body = (await res.json()) as SearchBody;

    expect(body.results.map((result) => result.id)).toContain("search-percent");
    expect(body.results.map((result) => result.id)).not.toContain(
      "search-plain"
    );

    for (const result of body.results) {
      expect(`${result.title} ${result.subtitle ?? ""}`).toContain("%");
    }
  });

  it("answers 401 with no session and 403 to an admin session that lost its role", async () => {
    const anonymous = await search("?q=admin");
    const cookie = await adminCookie();
    await database.db
      .update(users)
      .set({ role: "user" })
      .where(eq(users.email, "superadmin@example.test"));
    const demoted = await search("?q=admin", cookie);

    expect([anonymous.status, demoted.status]).toStrictEqual([401, 403]);
  });

  it.each([
    ["a q over 100 characters", `?q=${"a".repeat(101)}`],
    ["no q", ""],
    ["a blank q", "?q=%20%20"],
    ["a limit over 10", "?q=admin&limit=11"],
  ])("refuses %s with 400", async (_name, query) => {
    const res = await search(query, await adminCookie());

    expect(res.status).toBe(400);

    const body = (await res.json()) as { error: { code: string } };

    expect(body.error.code).toBe("invalid_request");
  });

  it("takes a q of exactly 100 characters", async () => {
    const res = await search(`?q=${"a".repeat(100)}`, await adminCookie());

    expect(res.status).toBe(200);
  });
});

function one(id: string, cookie?: string) {
  return app.request(
    `/admin/users/${encodeURIComponent(id)}`,
    {
      headers: {
        [AUDIENCE_HEADER]: "admin",
        ...(cookie === undefined ? {} : { cookie }),
        ...ORIGIN,
      },
    },
    database.env
  );
}

describe("GET /admin/users/:id", () => {
  it("answers one user in the shape a row of GET /admin/users has", async () => {
    const cookie = await adminCookie();
    const listRes = await list("", cookie);
    const listed = (await listRes.json()) as {
      users: Record<string, unknown>[];
    };
    const [first] = listed.users;
    const res = await one(String(first?.id), cookie);

    expect(res.status).toBe(200);

    const body = (await res.json()) as { user: Record<string, unknown> };

    expect(body.user).toStrictEqual(first);
  });

  it("answers 404 for an id no user has", async () => {
    const res = await one("no-such-user", await adminCookie());

    expect(res.status).toBe(404);

    const body = (await res.json()) as { error: { code: string } };

    expect(body.error.code).toBe("not_found");
  });

  it("answers 401 with no session and 403 to an admin session that lost its role", async () => {
    const anonymous = await one("no-such-user");
    const cookie = await adminCookie();
    await database.db
      .update(users)
      .set({ role: "user" })
      .where(eq(users.email, "superadmin@example.test"));
    const demoted = await one("no-such-user", cookie);

    expect([anonymous.status, demoted.status]).toStrictEqual([401, 403]);
  });
});
