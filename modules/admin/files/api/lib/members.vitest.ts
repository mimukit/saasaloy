// Tests for ./members.ts.

import { describe, expect, it } from "vitest";
import { authRefusal, splitMembers } from "./members";

const created = new Date("2026-10-03T09:00:00.000Z");
const updated = new Date("2026-10-20T09:00:00.000Z");

const users = [
  {
    banned: false,
    createdAt: created,
    email: "rafi@acme.test",
    id: "rafi",
    name: "Rafi Hasan",
    role: "admin",
    updatedAt: updated,
  },
  {
    createdAt: created,
    email: "nadia@acme.test",
    id: "nadia",
    name: "Nadia Rahman",
    role: "superadmin",
    updatedAt: updated,
  },
  {
    banned: true,
    createdAt: created,
    email: "imran@acme.test",
    id: "imran",
    name: "Imran Chowdhury",
    role: "admin",
    updatedAt: updated,
  },
  {
    banned: true,
    createdAt: created,
    email: "old@acme.test",
    id: "old",
    name: "Old Hand",
    role: null,
    updatedAt: "2026-09-01T00:00:00.000Z",
  },
];

describe(splitMembers, () => {
  const removedAt = new Date("2026-11-01T14:22:00.000Z");
  const split = splitMembers(
    users,
    {
      added: new Map([["rafi", { at: created, by: "Nadia Rahman" }]]),
      removed: new Map([["imran", { at: removedAt, by: "Nadia Rahman" }]]),
      signedIn: new Map([["nadia", new Date("2026-11-04T09:12:00.000Z")]]),
    },
    "admin"
  );

  it("puts a banned account on the removed side and sorts active by name", () => {
    expect(split.members.map((member) => member.id)).toStrictEqual([
      "nadia",
      "rafi",
    ]);
    expect(split.removed.map((member) => member.id)).toStrictEqual([
      "imran",
      "old",
    ]);
  });

  it("reads the removal date and person from the member.remove row", () => {
    expect(split.removed[0]).toStrictEqual({
      createdAt: created.toISOString(),
      email: "imran@acme.test",
      id: "imran",
      name: "Imran Chowdhury",
      removedAt: removedAt.toISOString(),
      removedBy: "Nadia Rahman",
      role: "admin",
    });
  });

  it("falls back to updatedAt and no person for a removal with no row", () => {
    expect(split.removed[1]?.removedAt).toBe("2026-09-01T00:00:00.000Z");
    expect(split.removed[1]?.removedBy).toBeNull();
    expect(split.removed[1]?.role).toBe("admin");
  });

  it("carries who added a member and their last sign-in, or null", () => {
    const [nadia, rafi] = split.members;

    expect(nadia?.addedBy).toBeNull();
    expect(nadia?.lastSignInAt).toBe("2026-11-04T09:12:00.000Z");
    expect(rafi?.addedBy).toBe("Nadia Rahman");
    expect(rafi?.lastSignInAt).toBeNull();
  });
});

describe(authRefusal, () => {
  it("reads a Better Auth refusal's status and message", () => {
    expect(
      authRefusal({ body: { message: "Invalid password" }, statusCode: 400 })
    ).toStrictEqual({ message: "Invalid password", status: 400 });
    expect(authRefusal({ statusCode: 403 })).toStrictEqual({
      message: "refused",
      status: 403,
    });
  });

  it("answers null for anything else, a 500 included", () => {
    expect(authRefusal(new Error("boom"))).toBeNull();
    expect(authRefusal({ statusCode: 500 })).toBeNull();
    expect(authRefusal(null)).toBeNull();
    expect(authRefusal("403")).toBeNull();
  });
});
