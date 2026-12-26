// Tests for ./activity.ts.

import { describe, expect, it } from "vitest";
import {
  activityListKey,
  activityPageQuery,
  activityParams,
  activitySearch,
  agoLabel,
  changeRows,
  rangeStart,
  searchOf,
  valueText,
  whenLabel,
} from "./activity";

// Local times, so the day boundaries hold in any time zone the tests run in.
const now = new Date(2026, 10, 4, 12, 0, 0);

describe(rangeStart, () => {
  it("starts today at local midnight and a day range that many days back", () => {
    expect(rangeStart("today", now)).toBe(
      new Date(2026, 10, 4, 0, 0, 0).toISOString()
    );
    expect(rangeStart("7d", now)).toBe(
      new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
    );
    expect(rangeStart("all", now)).toBeUndefined();
  });
});

describe("activitySearch and searchOf", () => {
  it("keep the known filters and drop the defaults and the rest", () => {
    expect(
      activitySearch({ actor: "u1", area: "payments", range: "30d", x: 1 })
    ).toStrictEqual({ actor: "u1", area: "payments", range: "30d" });
    expect(
      activitySearch({ actor: "", area: "all", range: "7d" })
    ).toStrictEqual({});
    expect(activitySearch({ range: "forever", area: 3 })).toStrictEqual({});
  });

  it("keep the search text, and drop a blank one", () => {
    expect(activitySearch({ q: "INV-2041" })).toStrictEqual({ q: "INV-2041" });
    expect(activitySearch({ q: "   " })).toStrictEqual({});
    expect(activitySearch({ q: 1004 })).toStrictEqual({ q: "1004" });
    expect(activitySearch({ q: true })).toStrictEqual({});
    expect(searchOf(undefined, "all", "7d", " 1004 ")).toStrictEqual({
      q: "1004",
    });
    expect(searchOf(undefined, "all", "7d", "  ")).toStrictEqual({});
  });

  it("write a filter change with the defaults left out", () => {
    expect(searchOf(undefined, "all", "7d")).toStrictEqual({});
    expect(searchOf("u1", "members", "today")).toStrictEqual({
      actor: "u1",
      area: "members",
      range: "today",
    });
  });
});

describe(activityParams, () => {
  it("sends only the filters that narrow, and the cursor when given", () => {
    expect(
      activityParams({ area: "all", q: "  ", range: "all" }, now)
    ).toStrictEqual({});
    expect(
      activityParams(
        { actor: "u1", area: "flags", q: " INV ", range: "today" },
        now,
        "c1"
      )
    ).toStrictEqual({
      actor: "u1",
      area: "flags",
      cursor: "c1",
      from: new Date(2026, 10, 4).toISOString(),
      q: "INV",
    });
  });
});

describe("activityListKey and activityPageQuery", () => {
  it("fix the range start in the key, so every page of one list sends the same from", () => {
    const key = activityListKey(
      { area: "all", q: "", range: "7d" },
      new Date(2026, 10, 4, 12, 0, 0)
    );
    const from = new Date(
      new Date(2026, 10, 4, 12, 0, 0).getTime() - 7 * 24 * 60 * 60 * 1000
    ).toISOString();

    expect(key).toStrictEqual(["admin", "activity", "list", { from }]);
    expect(activityPageQuery(key)).toStrictEqual({ from });
    expect(activityPageQuery(key, "c1")).toStrictEqual({ cursor: "c1", from });
    expect(activityPageQuery(key, "c2")).toStrictEqual({ cursor: "c2", from });
  });

  it("give a later start a different key, so the lists never mix", () => {
    const filters = { area: "all", q: "", range: "today" } as const;

    expect(
      activityListKey(filters, new Date(2026, 10, 4, 12))
    ).not.toStrictEqual(activityListKey(filters, new Date(2026, 10, 5, 12)));
    expect(
      activityListKey({ area: "all", q: "", range: "all" }, now)
    ).toStrictEqual(["admin", "activity", "list", {}]);
  });
});

describe("whenLabel and agoLabel", () => {
  it("name today and yesterday, then the date", () => {
    expect(whenLabel(new Date(2026, 10, 4, 10, 41).toISOString(), now)).toBe(
      "Today, 10:41"
    );
    expect(whenLabel(new Date(2026, 10, 3, 17, 40).toISOString(), now)).toBe(
      "Yesterday, 17:40"
    );
    expect(whenLabel(new Date(2026, 10, 1, 14, 22).toISOString(), now)).toBe(
      "1 Nov 2026, 14:22"
    );
    expect(
      whenLabel(new Date(2026, 10, 2, 9, 0).toISOString(), now, {
        withTime: false,
      })
    ).toBe("2 Nov 2026");
  });

  it("say how long ago", () => {
    expect(agoLabel(new Date(2026, 10, 4, 11, 59, 30).toISOString(), now)).toBe(
      "just now"
    );
    expect(agoLabel(new Date(2026, 10, 4, 11, 15).toISOString(), now)).toBe(
      "45 min ago"
    );
    expect(agoLabel(new Date(2026, 10, 4, 10, 0).toISOString(), now)).toBe(
      "2 h ago"
    );
    expect(agoLabel(new Date(2026, 10, 3, 18, 0).toISOString(), now)).toBe(
      "Yesterday"
    );
  });
});

describe("changeRows and valueText", () => {
  it("list every stored field once, with each side", () => {
    expect(
      changeRows({ status: "submitted" }, { note: "ok", status: "successful" })
    ).toStrictEqual([
      { after: "successful", before: "submitted", field: "status" },
      { after: "ok", before: undefined, field: "note" },
    ]);
    expect(changeRows(null, null)).toStrictEqual([]);
  });

  it("write a missing value as a dash", () => {
    // A field one side of the change does not hold reads as undefined.
    expect(valueText(changeRows({ a: 1 }, null)[0]?.after)).toBe("–");
    expect(valueText(null)).toBe("–");
    expect(valueText(false)).toBe("false");
    expect(valueText(12)).toBe("12");
    expect(valueText({ a: 1 })).toBe('{"a":1}');
  });
});
