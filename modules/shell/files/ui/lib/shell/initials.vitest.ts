// Tests for ./initials.ts.

import { describe, expect, it } from "vitest";
import { initialsOf } from "./initials";

describe(initialsOf, () => {
  it("takes the first letter of the first two words", () => {
    expect(initialsOf("Ada Lovelace")).toBe("AL");
  });

  it("takes one letter from a single-word name", () => {
    expect(initialsOf("ada")).toBe("A");
  });

  it("stops at two letters however many words there are", () => {
    expect(initialsOf("Ada Byron King Lovelace")).toBe("AB");
  });

  it("collapses padding and runs of whitespace", () => {
    expect(initialsOf("  a   b  c ")).toBe("AB");
  });

  it("keeps an emoji or a combined letter whole, never half a surrogate pair", () => {
    expect(initialsOf("🦊 Fox")).toBe("🦊F");
    expect(initialsOf("👩‍💻 Dev")).toBe("👩‍💻D");
    // "e" followed by a combining acute accent is one grapheme.
    expect(initialsOf("e\u0301mile zola")).toBe("E\u0301Z");
  });

  it("keeps two initials when uppercasing expands a letter", () => {
    expect(initialsOf("ßa ßb")).toBe("SS");
  });

  it("falls back to a question mark for an empty name", () => {
    expect(initialsOf("")).toBe("?");
    expect(initialsOf("   ")).toBe("?");
  });

  // A phone sign-up has no name yet, so Better Auth stores the number as the name.
  it("takes the last two digits of a phone number", () => {
    for (const name of [
      "+8801700000001",
      " +880 1700-000001 ",
      "+1 (202) 555-0101",
    ]) {
      expect(initialsOf(name), name).toBe("01");
    }
  });

  it("keeps the word rule for a name that only holds digits or a plus", () => {
    expect(initialsOf("Agent 47")).toBe("A4");
    expect(initialsOf("+1 Club")).toBe("+C");
    expect(initialsOf("2026")).toBe("2");
  });
});
