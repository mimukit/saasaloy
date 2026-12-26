// Tests for ./updated-at.ts.

import { describe, expect, it } from "vitest";
import { updatedLabel } from "./updated-at";

const WORDS = {
  justNow: "Updated just now",
  seconds: "Updated {n}s ago",
  minutes: "Updated {n}m ago",
  hours: "Updated {n}h ago",
};

const AT = 1_000_000;

describe(updatedLabel, () => {
  it("reads just now under 10 seconds, and for a time ahead of the clock", () => {
    expect(updatedLabel(AT, AT + 9999, WORDS)).toBe("Updated just now");
    expect(updatedLabel(AT, AT - 5000, WORDS)).toBe("Updated just now");
  });

  it("counts seconds, then minutes, then hours", () => {
    expect(updatedLabel(AT, AT + 12_000, WORDS)).toBe("Updated 12s ago");
    expect(updatedLabel(AT, AT + 60_000, WORDS)).toBe("Updated 1m ago");
    expect(updatedLabel(AT, AT + 59 * 60_000, WORDS)).toBe("Updated 59m ago");
    expect(updatedLabel(AT, AT + 2 * 3_600_000, WORDS)).toBe("Updated 2h ago");
  });
});
