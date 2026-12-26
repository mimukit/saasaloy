import { waitlistEntries } from "@repo/db/schema/waitlist";
import { testDatabase } from "@repo/db/testing";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import app from "../index";

// The public waitlist form against the test database. It takes no session and belongs to
// no tenant, so it has no 401 and no 403 case.
//
// In the saasaloy repo this file is named `.vitest.ts`; the descriptor renames it.

const database = testDatabase();

const EMAIL = "route-test@waitlist.test";

function join(body: unknown) {
  return app.request(
    "/waitlist",
    {
      body: JSON.stringify(body),
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
      },
      method: "POST",
    },
    database.env
  );
}

function rows() {
  return database.db
    .select({ email: waitlistEntries.email })
    .from(waitlistEntries)
    .where(eq(waitlistEntries.email, EMAIL));
}

describe("POST /waitlist", () => {
  it("stores a new address once, and answers a repeat the same way", async () => {
    const first = await join({ email: EMAIL });

    expect(first.status).toBe(201);
    await expect(first.json()).resolves.toStrictEqual({ ok: true });

    const again = await join({ email: EMAIL });

    expect(again.status, "a repeat tells a stranger nothing").toBe(201);
    await expect(rows()).resolves.toStrictEqual([{ email: EMAIL }]);
  });

  it("refuses text that is no address, and stores nothing", async () => {
    const res = await join({ email: "not an address" });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "invalid_input" },
    });
    await expect(rows()).resolves.toStrictEqual([]);
  });
});
