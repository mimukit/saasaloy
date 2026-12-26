// Tests for ./audit-query.ts.

import { describe, expect, it } from "vitest";
import { areaCounts, decodeCursor, encodeCursor } from "./audit-query";

describe("encodeCursor and decodeCursor", () => {
  it("round-trip a cursor", () => {
    const cursor = {
      createdAt: new Date("2026-11-04T10:41:07.123Z"),
      id: "a1b2",
    };
    const text = encodeCursor(cursor);

    expect(text).toBe("2026-11-04T10:41:07.123Z~a1b2");
    expect(decodeCursor(text)).toStrictEqual(cursor);
  });

  it("refuse anything encodeCursor did not write", () => {
    for (const text of [
      "",
      "nonsense",
      "2026~",
      "1~abc",
      "2026-11-04T10:41:07Z~abc",
      "2026-11-04T10:41:07.123Z~",
      "2026-11-04T10:41:07.123Z~a~b",
      "2026-13-45T10:41:07.123Z~abc",
    ]) {
      expect(decodeCursor(text), text).toBeNull();
    }
  });
});

describe(areaCounts, () => {
  const areaOf = (action: string) =>
    action.startsWith("member.")
      ? "members"
      : action.startsWith("payment.")
        ? "payments"
        : null;

  it("sums actions by area and into all", () => {
    expect(
      areaCounts(
        { "member.add": 2, "member.remove": 1, "payment.refund.create": 4 },
        ["members", "payments", "flags"],
        areaOf
      )
    ).toStrictEqual({ all: 7, flags: 0, members: 3, payments: 4 });
  });

  it("counts an action no module names under all only", () => {
    expect(
      areaCounts({ "widget.polish": 5 }, ["members"], areaOf)
    ).toStrictEqual({
      all: 5,
      members: 0,
    });
  });
});
