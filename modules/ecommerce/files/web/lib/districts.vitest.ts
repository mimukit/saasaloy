// Tests for the district list.

import { describe, expect, it } from "vitest";
import { BANGLADESH_DISTRICTS } from "./districts";

describe("BANGLADESH_DISTRICTS list", () => {
  it("holds the 64 districts", () => {
    expect(BANGLADESH_DISTRICTS).toHaveLength(64);
  });

  it("names each district once, in any case", () => {
    const names = BANGLADESH_DISTRICTS.map((name) => name.toLowerCase());

    expect(new Set(names).size).toBe(names.length);
  });

  it("lists them in alphabetical order with no blank name", () => {
    expect(
      BANGLADESH_DISTRICTS.every((name) => name.trim() === name && name !== "")
    ).toBeTruthy();
    expect(
      [...BANGLADESH_DISTRICTS].toSorted((a, b) => a.localeCompare(b, "en"))
    ).toStrictEqual([...BANGLADESH_DISTRICTS]);
  });

  it("includes the capital and the renamed districts by their current names", () => {
    for (const name of [
      "Dhaka",
      "Chattogram",
      "Cumilla",
      "Barishal",
      "Bogura",
      "Jashore",
    ]) {
      expect(BANGLADESH_DISTRICTS, name).toContain(name);
    }
  });
});
