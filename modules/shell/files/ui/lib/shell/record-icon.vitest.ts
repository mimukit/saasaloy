// Tests for ./record-icon.ts. This file is NOT in the descriptor's `files` list, so
// `add shell` never copies it into a project; it runs here under `pnpm test:modules`.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { recordIcon } from "./record-icon.ts";

const ROWS = [
  { to: "/", icon: "home" },
  { to: "/shop", icon: "shop" },
  { to: "/shop/orders", icon: "orders" },
  { to: "/users", icon: "users" },
];

describe("recordIcon", () => {
  it("takes the icon of the longest row that holds the path", () => {
    assert.equal(recordIcon("/shop/orders/abc", ROWS), "orders");
    assert.equal(recordIcon("/shop/products/abc", ROWS), "shop");
  });

  it("matches a row's own path", () => {
    assert.equal(recordIcon("/users", ROWS), "users");
  });

  it("ignores the search and the hash", () => {
    assert.equal(recordIcon("/users?user=abc#top", ROWS), "users");
  });

  it("needs a whole path segment, not a prefix of one", () => {
    assert.equal(recordIcon("/usersettings", ROWS), undefined);
  });

  it("never takes the / row", () => {
    assert.equal(recordIcon("/nowhere", ROWS), undefined);
    assert.equal(recordIcon("/", ROWS), undefined);
  });
});
