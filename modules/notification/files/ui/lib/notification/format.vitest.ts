// Tests for ./format.ts.

import { describe, expect, it } from "vitest";
import { badgeText, relativeTime } from "./format";

describe(badgeText, () => {
  it("shows no badge at 0 or for an unknown count", () => {
    expect(badgeText(0)).toBeNull();
    // oxlint-disable-next-line unicorn/no-useless-undefined -- an unknown count is the case under test.
    expect(badgeText(undefined)).toBeNull();
    expect(badgeText(Number.NaN)).toBeNull();
  });

  it("shows the count up to 99 and 99+ above it", () => {
    expect(badgeText(3)).toBe("3");
    expect(badgeText(99)).toBe("99");
    expect(badgeText(100)).toBe("99+");
  });
});

describe(relativeTime, () => {
  const now = new Date("2026-11-04T12:00:00Z");
  const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000);

  it("rounds down to the largest whole unit", () => {
    expect(relativeTime(ago(4 * 60 + 30), now)).toBe("4 minutes ago");
    expect(relativeTime(ago(90 * 60), now)).toBe("1 hour ago");
    expect(relativeTime(ago(3 * 24 * 60 * 60), now)).toBe("3 days ago");
  });

  it("says yesterday and last week for one day and one week", () => {
    expect(relativeTime(ago(30 * 60 * 60), now)).toBe("yesterday");
    expect(relativeTime(ago(8 * 24 * 60 * 60), now)).toBe("last week");
  });

  it("reads now for under a minute and for a future time", () => {
    expect(relativeTime(ago(20), now)).toBe("now");
    expect(relativeTime(ago(-120), now)).toBe("now");
  });

  it("reads an ISO string and returns nothing for a bad one", () => {
    expect(relativeTime("2026-11-04T11:00:00.000Z", now)).toBe("1 hour ago");
    expect(relativeTime("not a date", now)).toBe("");
  });
});
