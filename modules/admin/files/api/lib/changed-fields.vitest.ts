// Tests for ./changed-fields.ts.

import { describe, expect, it } from "vitest";
import { changedFields, flatten, refusedKey } from "./changed-fields";

describe(changedFields, () => {
  it("keeps only the fields that changed, each side its own value", () => {
    expect(
      changedFields(
        { assignedTo: null, status: "open", subject: "Box" },
        { assignedTo: null, status: "resolved", subject: "Box" }
      )
    ).toStrictEqual({
      after: { status: "resolved" },
      before: { status: "open" },
    });
  });

  it("keys a nested field by its dot path", () => {
    expect(
      changedFields(
        { rates: { us: { fx: 122, perKg: 1800 } }, validHours: 72 },
        { rates: { us: { fx: 122, perKg: 1900 } }, validHours: 72 }
      )
    ).toStrictEqual({
      after: { "rates.us.perKg": 1900 },
      before: { "rates.us.perKg": 1800 },
    });
  });

  it("stores a create as after only and a delete as before only", () => {
    expect(changedFields(null, { name: "Rafi" })).toStrictEqual({
      after: { name: "Rafi" },
      before: null,
    });
    expect(changedFields({ name: "Rafi" }, null)).toStrictEqual({
      after: null,
      before: { name: "Rafi" },
    });
  });

  it("keeps a field on the side that has it when the other side drops it", () => {
    expect(
      changedFields({ note: "x", status: "a" }, { status: "a" })
    ).toStrictEqual({
      after: null,
      before: { note: "x" },
    });
  });

  it("writes a Date as its ISO string and compares arrays whole", () => {
    const at = new Date("2026-10-28T09:00:00Z");

    expect(
      changedFields({ at: null, tags: ["a"] }, { at, tags: ["a", "b"] })
    ).toStrictEqual({
      after: { at: "2026-10-28T09:00:00.000Z", tags: ["a", "b"] },
      before: { at: null, tags: ["a"] },
    });
  });

  it("answers null on both sides when nothing changed", () => {
    expect(changedFields({ a: 1 }, { a: 1 })).toStrictEqual({
      after: null,
      before: null,
    });
  });
});

describe(flatten, () => {
  it("skips an undefined field", () => {
    expect(flatten({ a: undefined, b: 2 })).toStrictEqual({ b: 2 });
  });

  it("keeps an empty object as a leaf", () => {
    expect(flatten({ a: {}, b: { c: 1 } })).toStrictEqual({ a: {}, "b.c": 1 });
  });
});

describe(refusedKey, () => {
  it("refuses a password under any path", () => {
    expect(refusedKey({ name: "Rafi", password: "x" })).toBe("password");
    expect(refusedKey({ "account.newPassword": "x" })).toBe(
      "account.newPassword"
    );
    expect(refusedKey({ "password.hash": "x" })).toBe("password.hash");
  });

  it("passes fields that name no password", () => {
    expect(refusedKey({ name: "Rafi" })).toBeNull();
    expect(refusedKey(null)).toBeNull();
  });
});
