// Tests for ./greeting.ts.

import { describe, expect, it } from "vitest";
import { firstNameOf, greeting, greetingFor } from "./greeting";

describe(greetingFor, () => {
  it("says morning before noon, afternoon until 6 pm, evening after", () => {
    expect(greetingFor(0)).toBe("Good morning");
    expect(greetingFor(11)).toBe("Good morning");
    expect(greetingFor(12)).toBe("Good afternoon");
    expect(greetingFor(17)).toBe("Good afternoon");
    expect(greetingFor(18)).toBe("Good evening");
    expect(greetingFor(23)).toBe("Good evening");
  });
});

describe(firstNameOf, () => {
  it("takes the first word of a name", () => {
    expect(firstNameOf("Nadia Rahman")).toBe("Nadia");
    expect(firstNameOf("  Nadia \t Rahman ")).toBe("Nadia");
    expect(firstNameOf("nadia@example.com")).toBe("nadia@example.com");
  });

  it("has no first name for a blank or missing name", () => {
    expect(firstNameOf("")).toBeUndefined();
    expect(firstNameOf("   ")).toBeUndefined();
    expect(firstNameOf()).toBeUndefined();
    expect(firstNameOf(null)).toBeUndefined();
  });
});

describe(greeting, () => {
  it("adds the first name when there is one", () => {
    expect(greeting(14, "Nadia Rahman")).toBe("Good afternoon, Nadia");
    expect(greeting(8, "")).toBe("Good morning");
  });
});
