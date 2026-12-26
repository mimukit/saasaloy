import { describe, expect, it } from "vitest";
import { shortAge, withPage, withRead } from "./notification-list";

// Local times, so the calendar-day rule holds in every time zone the tests run in.
const now = new Date(2026, 11, 26, 10, 24);

function age(...at: [number, number, number, number, number]): string {
  return shortAge(new Date(...at).toISOString(), now);
}

describe(shortAge, () => {
  it("counts minutes and hours on the same day", () => {
    expect(age(2026, 11, 26, 10, 24)).toBe("now");
    expect(age(2026, 11, 26, 10, 22)).toBe("2m");
    expect(age(2026, 11, 26, 9, 24)).toBe("1h");
    expect(age(2026, 11, 26, 0, 0)).toBe("10h");
  });

  it("names yesterday by the calendar, not by 24 hours", () => {
    expect(age(2026, 11, 25, 23, 0)).toBe("Yesterday");
    expect(age(2026, 11, 25, 0, 5)).toBe("Yesterday");
  });

  it("counts days for a week, then shows the date", () => {
    expect(age(2026, 11, 24, 23, 0)).toBe("2d");
    expect(age(2026, 11, 20, 9, 0)).toBe("6d");
    expect(age(2026, 11, 19, 9, 0)).toMatch(/19/);
    expect(age(2025, 11, 19, 9, 0)).toMatch(/2025/);
  });

  it("reads a time in the future as now, and a bad one as nothing", () => {
    expect(age(2026, 11, 26, 10, 30)).toBe("now");
    expect(shortAge("not a date", now)).toBe("");
  });
});

const ROWS = [
  { id: "a", read: false },
  { id: "b", read: false },
];

describe(withRead, () => {
  it("marks one row and leaves the others", () => {
    expect(withRead(ROWS, "a")).toStrictEqual([
      { id: "a", read: true },
      { id: "b", read: false },
    ]);
  });
});

describe(withPage, () => {
  it("adds the next page and keeps a repeated row once", () => {
    expect(
      withPage(ROWS, [
        { id: "b", read: false },
        { id: "c", read: true },
      ]).map((row) => row.id)
    ).toStrictEqual(["a", "b", "c"]);
  });
});
