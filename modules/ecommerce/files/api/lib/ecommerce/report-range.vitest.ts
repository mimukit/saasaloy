// Tests for the report range.

import { describe, expect, it } from "vitest";
import { reportRange } from "./report-range";

// 2026-11-17 01:30 in Dhaka (UTC+6) is still 2026-11-16 in UTC.
const NOW = new Date("2026-11-16T19:30:00.000Z");
const DHAKA = "Asia/Dhaka";

describe(reportRange, () => {
  it("starts today at local midnight in the shop's time zone", () => {
    const range = reportRange({ range: "today" }, NOW, DHAKA);

    expect(range.from.toISOString()).toBe("2026-11-16T18:00:00.000Z");
    expect(range.to.toISOString()).toBe("2026-11-17T18:00:00.000Z");
    expect(range.days).toStrictEqual(["2026-11-17"]);
  });

  it("covers seven days ending today", () => {
    const range = reportRange({ range: "7d" }, NOW, DHAKA);

    expect(range.from.toISOString()).toBe("2026-11-10T18:00:00.000Z");
    expect(range.days).toHaveLength(7);
    expect(range.days[0]).toBe("2026-11-11");
    expect(range.days.at(-1)).toBe("2026-11-17");
  });

  it("covers thirty days ending today", () => {
    const range = reportRange({ range: "30d" }, NOW, DHAKA);

    expect(range.days).toHaveLength(30);
    expect(range.days[0]).toBe("2026-10-19");
  });

  it("takes a custom pair of dates, both included", () => {
    const range = reportRange(
      { from: "2026-11-01", range: "custom", to: "2026-11-03" },
      NOW,
      "UTC"
    );

    expect(range.from.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(range.to.toISOString()).toBe("2026-11-04T00:00:00.000Z");
    expect(range.days).toStrictEqual([
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
    ]);
  });

  it("refuses a custom range that ends before it starts", () => {
    expect(() =>
      reportRange(
        { from: "2026-11-03", range: "custom", to: "2026-11-01" },
        NOW,
        DHAKA
      )
    ).toThrow(/before/);
  });

  it("refuses a custom range with a date missing", () => {
    expect(() =>
      reportRange({ from: "2026-11-03", range: "custom" }, NOW, DHAKA)
    ).toThrow(/from and to/);
  });

  it("refuses a custom range longer than a year", () => {
    expect(() =>
      reportRange(
        { from: "2024-01-01", range: "custom", to: "2026-01-01" },
        NOW,
        DHAKA
      )
    ).toThrow(/366/);
  });
});
