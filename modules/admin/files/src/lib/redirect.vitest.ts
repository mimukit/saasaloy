// Tests for ./redirect.ts. The destination rule itself is tested in the shell's
// destination.test.ts; this file checks the admin's auth path and the call.

import { describe, expect, it } from "vitest";
import { DEFAULT_DESTINATION, resolveDestination } from "./redirect";

describe(resolveDestination, () => {
  it("returns a path the route tree matches", () => {
    expect(resolveDestination("/users?page=2", () => true)).toBe(
      "/users?page=2"
    );
  });

  it("falls back when the route tree matches nothing", () => {
    expect(resolveDestination("/nope", () => false)).toBe(DEFAULT_DESTINATION);
  });

  it("never sends the visitor back to the login screen", () => {
    expect(resolveDestination("/login", () => true)).toBe(DEFAULT_DESTINATION);
  });
});
