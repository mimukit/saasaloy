// Tests for ./initials.ts. This file is NOT in the descriptor's `files` list, so
// `add shell` never copies it into a project; it runs here under `pnpm test:modules`.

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

  it("stops at two letters however many words there are", () => {
    assert.equal(initialsOf("Ada Byron King Lovelace"), "AB");
  });

  it("collapses padding and runs of whitespace", () => {
    assert.equal(initialsOf("  a   b  c "), "AB");
  });

  it("keeps an emoji or a combined letter whole, never half a surrogate pair", () => {
    assert.equal(initialsOf("🦊 Fox"), "🦊F");
    assert.equal(initialsOf("👩‍💻 Dev"), "👩‍💻D");
    // "e" followed by a combining acute accent is one grapheme.
    assert.equal(initialsOf("e\u0301mile zola"), "E\u0301Z");
  });

  it("keeps two initials when uppercasing expands a letter", () => {
    assert.equal(initialsOf("ßa ßb"), "SS");
  });

  it("falls back to a question mark for an empty name", () => {
    assert.equal(initialsOf(""), "?");
    assert.equal(initialsOf("   "), "?");
  });
});
