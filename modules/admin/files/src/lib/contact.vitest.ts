import { describe, expect, it } from "vitest";

import { contactOf, placeholderPhone } from "./contact";

describe(contactOf, () => {
  it("shows the phone behind a phone sign-up's placeholder email", () => {
    expect(placeholderPhone("12025550101@phone.invalid")).toBe("+12025550101");
    expect(contactOf("12025550101@phone.invalid")).toBe("+12025550101");
  });

  it("keeps a real email", () => {
    expect(placeholderPhone("admin@example.test")).toBeNull();
    expect(contactOf("admin@example.test")).toBe("admin@example.test");
  });

  it("keeps an address that only looks like a placeholder", () => {
    for (const email of [
      "12025550101@phone.invalid.example",
      "ada12025550101@phone.invalid",
      "12025550101@phone.example",
      "@phone.invalid",
    ]) {
      expect(contactOf(email), email).toBe(email);
    }
  });
});
