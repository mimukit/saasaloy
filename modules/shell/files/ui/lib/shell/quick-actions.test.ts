// Tests for ./quick-actions.ts. This file is NOT in the descriptor's `files` list, so
// `add shell` never copies it into a project; it runs here under `pnpm test:modules`.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  orderQuickActions,
  quickActionLabel,
  quickActionRows,
} from "./quick-actions.ts";

describe("quickActionLabel", () => {
  it("shows the row label for true and the given text for a string", () => {
    assert.equal(quickActionLabel("Users", true), "Users");
    assert.equal(quickActionLabel("Users", "Find a user"), "Find a user");
  });
});

describe("quickActionRows", () => {
  it("keeps only the marked rows, in order, keyed by `to`", () => {
    const actions = quickActionRows([
      { to: "/", label: "Dashboard", shortcut: "G O" },
      {
        to: "/users",
        label: "Users",
        shortcut: "G U",
        quickAction: "Find a user",
      },
      { to: "/shop/products/new", label: "Add a product", quickAction: true },
    ]);
    assert.deepEqual(
      actions.map(({ key, label, shortcut, to }) => [key, label, shortcut, to]),
      [
        ["/users", "Find a user", "G U", "/users"],
        [
          "/shop/products/new",
          "Add a product",
          undefined,
          "/shop/products/new",
        ],
      ]
    );
  });
});

describe("orderQuickActions", () => {
  const action = (key: string) => ({ key, label: key });

  it("puts the listed keys first in list order and keeps the rest in theirs", () => {
    const ordered = orderQuickActions(
      [
        action("/activity"),
        action("/extra"),
        action("/users"),
        action("/more"),
      ],
      ["/users", "/payments", "/activity"]
    );
    assert.deepEqual(
      ordered.map((entry) => entry.key),
      ["/users", "/activity", "/extra", "/more"]
    );
  });
});
