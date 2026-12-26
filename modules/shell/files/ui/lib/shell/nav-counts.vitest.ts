// Tests for ./nav-counts.ts.

import { describe, expect, it } from "vitest";
import {
  chipText,
  dashboardChips,
  liveCount,
  navCountFromBody,
  navCountLabel,
  withLiveCounts,
} from "./nav-counts";

const areas = [
  {
    label: "Admin",
    to: "/",
    groups: [
      {
        label: "Manage",
        items: [
          { to: "/", label: "Overview" },
          { to: "/users", label: "Users", count: 0 },
          { to: "/payments", label: "Payments", count: 5 },
        ],
      },
    ],
  },
];

function countsOf(
  merged: ReturnType<typeof withLiveCounts<(typeof areas)[number]>>
) {
  return merged[0]?.groups[0]?.items.map((item) => [item.to, item.count]);
}

describe(liveCount, () => {
  it("lets a live count replace a static one", () => {
    expect(liveCount({ to: "/payments", count: 5 }, { "/payments": 2 })).toBe(
      2
    );
  });

  it("hides the badge for a live 0", () => {
    expect(
      liveCount({ to: "/payments", count: 5 }, { "/payments": 0 })
    ).toBeUndefined();
    expect(liveCount({ to: "/payments" }, { "/payments": 0 })).toBeUndefined();
  });

  it("keeps a static 0 when no live value is known", () => {
    expect(liveCount({ to: "/users", count: 0 }, {})).toBe(0);
  });

  it("ignores a live count for another row", () => {
    expect(liveCount({ to: "/users", count: 3 }, { "/payments": 7 })).toBe(3);
    expect(liveCount({ to: "/users" }, { "/payments": 7 })).toBeUndefined();
  });

  it("keeps the static count when the live value is undefined or not a number", () => {
    expect(
      liveCount({ to: "/payments", count: 5 }, { "/payments": undefined })
    ).toBe(5);
    expect(
      liveCount({ to: "/payments", count: 5 }, { "/payments": Number.NaN })
    ).toBe(5);
  });

  it("does not read inherited keys as live counts", () => {
    expect(liveCount({ to: "toString", count: 1 }, {})).toBe(1);
  });
});

describe(withLiveCounts, () => {
  it("sets every item's count by the rule and leaves the input alone", () => {
    const merged = withLiveCounts(areas, {
      "/payments": 0,
      "/users": 4,
      "/gone": 9,
    });

    expect(countsOf(merged)).toStrictEqual([
      ["/", undefined],
      ["/users", 4],
      ["/payments", undefined],
    ]);
    expect(areas[0]?.groups[0]?.items[2]?.count).toBe(5);
  });

  it("keeps the static counts when no live value is known", () => {
    expect(countsOf(withLiveCounts(areas, {}))).toStrictEqual([
      ["/", undefined],
      ["/users", 0],
      ["/payments", 5],
    ]);
  });
});

describe(navCountFromBody, () => {
  it("reads a finite count", () => {
    expect(navCountFromBody({ count: 3 })).toBe(3);
    expect(navCountFromBody({ count: 0 })).toBe(0);
  });

  it("throws on a body that is not { count: number }", () => {
    for (const body of [
      null,
      undefined,
      "3",
      3,
      {},
      { count: "3" },
      { count: null },
      { count: Number.NaN },
      { count: Number.POSITIVE_INFINITY },
    ]) {
      expect(() => navCountFromBody(body), JSON.stringify(body)).toThrow(
        TypeError
      );
    }
  });
});

describe(navCountLabel, () => {
  it("shows a count up to 99 as itself", () => {
    expect(navCountLabel(0)).toBe("0");
    expect(navCountLabel(7)).toBe("7");
    expect(navCountLabel(99)).toBe("99");
  });

  it("caps a count above 99 at 99+", () => {
    expect(navCountLabel(100)).toBe("99+");
    expect(navCountLabel(1284)).toBe("99+");
  });
});

const orders = {
  one: "order awaiting a call",
  other: "orders awaiting a call",
};

describe(chipText, () => {
  it("picks the singular for 1 and the plural otherwise", () => {
    expect(chipText(1, orders)).toBe("1 order awaiting a call");
    expect(chipText(3, orders)).toBe("3 orders awaiting a call");
    expect(chipText(1200, orders)).toBe("1,200 orders awaiting a call");
  });

  it("asks the locale's plural rules, not `count === 1`", () => {
    // French puts 0 and 1 in "one"; a chip never shows 0, but 1.5 shows the rule is read.
    expect(
      chipText(1.5, orders, "fr").endsWith("order awaiting a call")
    ).toBeTruthy();
    expect(
      chipText(1.5, orders, "en").endsWith("orders awaiting a call")
    ).toBeTruthy();
  });
});

describe(dashboardChips, () => {
  const sources = [
    { to: "/shop/orders", path: "/a", chip: orders },
    {
      to: "/payments",
      path: "/b",
      chip: { one: "payment to review", other: "payments to review" },
    },
    { to: "/sms", path: "/c" },
  ];

  it("shows one chip per entry with a chip and a count above 0, in order", () => {
    expect(
      dashboardChips(sources, { "/shop/orders": 3, "/payments": 1, "/sms": 9 })
    ).toStrictEqual([
      { to: "/shop/orders", text: "3 orders awaiting a call" },
      { to: "/payments", text: "1 payment to review" },
    ]);
  });

  it("hides the chip of a zero, unknown or broken count", () => {
    expect(
      dashboardChips(sources, { "/shop/orders": 0, "/payments": undefined })
    ).toStrictEqual([]);
    expect(
      dashboardChips(sources, { "/shop/orders": Number.NaN })
    ).toStrictEqual([]);
    expect(dashboardChips(sources, {})).toStrictEqual([]);
  });
});
