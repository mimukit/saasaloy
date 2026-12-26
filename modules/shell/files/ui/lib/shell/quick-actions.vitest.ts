// Tests for ./quick-actions.ts.

import { describe, expect, it } from "vitest";
import {
  orderQuickActions,
  quickActionLabel,
  quickActionRows,
} from "./quick-actions";

describe(quickActionLabel, () => {
  it("shows the row label for true and the given text for a string", () => {
    expect(quickActionLabel("Users", true)).toBe("Users");
    expect(quickActionLabel("Users", "Find a user")).toBe("Find a user");
  });
});

describe(quickActionRows, () => {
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

    expect(
      actions.map(({ key, label, shortcut, to }) => [key, label, shortcut, to])
    ).toStrictEqual([
      ["/users", "Find a user", "G U", "/users"],
      ["/shop/products/new", "Add a product", undefined, "/shop/products/new"],
    ]);
  });
});

describe(orderQuickActions, () => {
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

    expect(ordered.map((entry) => entry.key)).toStrictEqual([
      "/users",
      "/activity",
      "/extra",
      "/more",
    ]);
  });
});
