// Tests for ./redirect.ts. This file is NOT in the descriptor's `scaffolds[].files` list,
// so `add admin` never copies it into a user's project; it runs here under
// `pnpm test:modules`. The destination rule itself is tested in the shell's
// destination.test.ts; this file checks the admin's auth path and the call.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_DESTINATION, resolveDestination } from "./redirect.ts";

describe("resolveDestination", () => {
  it("returns a path the route tree matches", () => {
    assert.equal(
      resolveDestination("/users?page=2", () => true),
      "/users?page=2"
    );
  });

  it("falls back when the route tree matches nothing", () => {
    assert.equal(
      resolveDestination("/nope", () => false),
      DEFAULT_DESTINATION
    );
  });

  it("never sends the visitor back to the login screen", () => {
    assert.equal(
      resolveDestination("/login", () => true),
      DEFAULT_DESTINATION
    );
  });
});
