// Tests for ./shortcut-hints.ts.

import { describe, expect, it } from "vitest";
import type { PendingShortcut } from "./commands";
import { sidebarHints } from "./shortcut-hints";

const USERS: PendingShortcut = {
  shortcut: "G U",
  title: "Go to Users",
  rest: [["U"]],
};
const NEW_USER: PendingShortcut = {
  shortcut: "G N",
  title: "Go to New user",
  rest: [["N"]],
};

describe(sidebarHints, () => {
  it("puts a hint on its row and lists a hint with no row at the foot", () => {
    const { rows, offSidebar } = sidebarHints(
      ["G O", "G U", undefined],
      [USERS, NEW_USER]
    );

    expect([...rows.entries()]).toStrictEqual([["G U", USERS]]);
    expect(offSidebar).toStrictEqual([NEW_USER]);
  });

  it("shows nothing when no sequence is in progress", () => {
    const { rows, offSidebar } = sidebarHints(["G U"], []);

    expect(rows.size).toBe(0);
    expect(offSidebar).toStrictEqual([]);
  });
});
