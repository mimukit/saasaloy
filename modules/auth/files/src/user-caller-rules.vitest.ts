// Tests for the rule `requireUser` throws on (`./user-caller-rules.ts`).

import { describe, expect, it } from "vitest";
import { demandDenial } from "./user-caller-rules";
import type { ScopedPrincipal } from "./user-caller-rules";

const key = (statements: ScopedPrincipal["statements"]): ScopedPrincipal => ({
  id: "key_1",
  kind: "apiKey",
  statements,
});

describe(demandDenial, () => {
  it("passes a signed-in person on any demand that names a pair", () => {
    expect(demandDenial({ kind: "user" }, { notes: ["delete"] })).toBeNull();
  });

  it("passes a key that holds every demanded action", () => {
    const holder = key({ notes: ["read", "write"] });

    expect(demandDenial(holder, { notes: ["read"] })).toBeNull();
    expect(demandDenial(holder, { notes: ["read", "write"] })).toBeNull();
  });

  it("refuses a key on the first pair it lacks, with the shared text", () => {
    expect(
      demandDenial(key({ notes: ["read"] }), { notes: ["read", "delete"] })
    ).toStrictEqual({
      message: "permission required: notes:delete",
      status: 403,
    });
    expect(demandDenial(key({}), { files: ["read"] })).toStrictEqual({
      message: "permission required: files:read",
      status: 403,
    });
  });

  it("never reads an inherited property as a held scope", () => {
    expect(demandDenial(key({}), { toString: ["read"] })).toStrictEqual({
      message: "permission required: toString:read",
      status: 403,
    });
  });

  it("refuses an empty demand for every caller", () => {
    const empty = { message: "permission required", status: 403 };

    expect(demandDenial({ kind: "user" }, {})).toStrictEqual(empty);
    expect(demandDenial(key({ a: ["b"] }), { a: [] })).toStrictEqual(empty);
    expect(demandDenial({ kind: "user" }, { a: undefined })).toStrictEqual(
      empty
    );
  });
});
