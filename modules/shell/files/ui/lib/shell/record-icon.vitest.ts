// Tests for ./record-icon.ts.

import { describe, expect, it } from "vitest";
import { recordIcon } from "./record-icon";

const ROWS = [
  { to: "/", icon: "home" },
  { to: "/shop", icon: "shop" },
  { to: "/shop/orders", icon: "orders" },
  { to: "/users", icon: "users" },
];

describe(recordIcon, () => {
  it("takes the icon of the longest row that holds the path", () => {
    expect(recordIcon("/shop/orders/abc", ROWS)).toBe("orders");
    expect(recordIcon("/shop/products/abc", ROWS)).toBe("shop");
  });

  it("matches a row's own path", () => {
    expect(recordIcon("/users", ROWS)).toBe("users");
  });

  it("ignores the search and the hash", () => {
    expect(recordIcon("/users?user=abc#top", ROWS)).toBe("users");
  });

  it("needs a whole path segment, not a prefix of one", () => {
    expect(recordIcon("/usersettings", ROWS)).toBeUndefined();
  });

  it("never takes the / row", () => {
    expect(recordIcon("/nowhere", ROWS)).toBeUndefined();
    expect(recordIcon("/", ROWS)).toBeUndefined();
  });
});
