// Tests for ./attention.ts.

import { describe, expect, it } from "vitest";
import { attentionRows } from "./attention";

const SOURCES = [
  { to: "/payments", label: "Payments to review" },
  { to: "/support", label: "Open support tickets" },
  { to: "/quotes", label: "Quotes to price" },
];

describe(attentionRows, () => {
  it("keeps the queues with work, in the order given, and sums them", () => {
    expect(
      attentionRows(SOURCES, { "/payments": 2, "/support": 0, "/quotes": 3 })
    ).toStrictEqual({
      rows: [
        { to: "/payments", label: "Payments to review", count: 2 },
        { to: "/quotes", label: "Quotes to price", count: 3 },
      ],
      total: 5,
    });
  });

  it("hides a queue whose count is unknown", () => {
    expect(attentionRows(SOURCES, { "/payments": undefined })).toStrictEqual({
      rows: [],
      total: 0,
    });
  });
});
