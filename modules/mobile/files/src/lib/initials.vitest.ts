import { describe, expect, it } from "vitest";
import { initialsOf } from "./initials";

describe(initialsOf, () => {
  it("takes the first letter of the first two words", () => {
    expect(initialsOf("Ada Lovelace")).toBe("AL");
  });

  it("takes one letter from a single-word name", () => {
    expect(initialsOf("ada")).toBe("A");
  });

  it("stops at two letters", () => {
    expect(initialsOf("Ada Byron King Lovelace")).toBe("AB");
  });

  it("is empty for a blank name", () => {
    expect(initialsOf("   ")).toBe("");
  });
});
