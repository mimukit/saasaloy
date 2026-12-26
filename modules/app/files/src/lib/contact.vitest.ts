// Tests for ./contact.ts.

import { describe, expect, it } from "vitest";

import { contactOf } from "./contact";

describe(contactOf, () => {
  it("names a phone sign-up by its phone", () => {
    expect(contactOf("12025557101@phone.invalid")).toBe("+12025557101");
  });

  it("keeps a real email as it is", () => {
    expect(contactOf("member@example.test")).toBe("member@example.test");
  });

  it("keeps an address on another .invalid host", () => {
    expect(contactOf("12025557101@mail.invalid")).toBe(
      "12025557101@mail.invalid"
    );
  });

  it("keeps a placeholder with a non-digit local part", () => {
    expect(contactOf("sam@phone.invalid")).toBe("sam@phone.invalid");
  });
});
