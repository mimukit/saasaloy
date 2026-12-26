// Tests for ./redirect.ts. The destination rule itself is tested in the shell's
// destination.test.ts; this file checks the app's auth paths and the call.

import { describe, expect, it } from "vitest";
import {
  AUTH_PATHS,
  DEFAULT_DESTINATION,
  resolveDestination,
} from "./redirect";

describe("the auth paths", () => {
  it("holds the sign-in and sign-up screens", () => {
    expect(AUTH_PATHS.has("/sign-in")).toBeTruthy();
    expect(AUTH_PATHS.has("/sign-up")).toBeTruthy();
  });
});

describe(resolveDestination, () => {
  it("returns a path the route tree matches", () => {
    expect(resolveDestination("/settings?tab=profile", () => true)).toBe(
      "/settings?tab=profile"
    );
  });

  it("falls back when the route tree matches nothing", () => {
    expect(resolveDestination("/nope", () => false)).toBe(DEFAULT_DESTINATION);
  });

  it("never sends the visitor back to the sign-in screen", () => {
    expect(resolveDestination("/sign-in", () => true)).toBe(
      DEFAULT_DESTINATION
    );
  });

  it("never sends the visitor back to the sign-up screen", () => {
    expect(resolveDestination("/sign-up?redirect=/", () => true)).toBe(
      DEFAULT_DESTINATION
    );
  });
});
