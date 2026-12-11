// Tests for ./initials.ts. Not shipped: see ./session-storage.test.ts.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { initialsOf } from "./initials.ts";

describe("initialsOf", () => {
  it("takes the first letter of the first two words", () => {
    assert.equal(initialsOf("Ada Lovelace"), "AL");
  });

  it("takes one letter from a single-word name", () => {
    assert.equal(initialsOf("ada"), "A");
  });

  it("stops at two letters", () => {
    assert.equal(initialsOf("Ada Byron King Lovelace"), "AB");
  });

  it("is empty for a blank name", () => {
    assert.equal(initialsOf("   "), "");
  });
});
