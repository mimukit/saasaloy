// Tests for ./redirect.ts. This file is NOT in the descriptor's `scaffolds[].files` list,
// so `add app` never copies it into a user's project; it runs here under
// `pnpm test:modules`. The destination rule itself is tested in the shell's
// destination.test.ts; this file checks the app's auth paths and the call.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AUTH_PATHS,
  DEFAULT_DESTINATION,
  resolveDestination,
} from "./redirect.ts";

describe("AUTH_PATHS", () => {
  it("holds the sign-in and sign-up screens", () => {
    assert.ok(AUTH_PATHS.has("/sign-in"));
    assert.ok(AUTH_PATHS.has("/sign-up"));
  });
});

describe("resolveDestination", () => {
  it("returns a path the route tree matches", () => {
    assert.equal(
      resolveDestination("/settings?tab=profile", () => true),
      "/settings?tab=profile"
    );
  });

  it("falls back when the route tree matches nothing", () => {
    assert.equal(
      resolveDestination("/nope", () => false),
      DEFAULT_DESTINATION
    );
  });

  it("never sends the visitor back to the sign-in screen", () => {
    assert.equal(
      resolveDestination("/sign-in", () => true),
      DEFAULT_DESTINATION
    );
  });

  it("never sends the visitor back to the sign-up screen", () => {
    assert.equal(
      resolveDestination("/sign-up?redirect=/", () => true),
      DEFAULT_DESTINATION
    );
  });
});
