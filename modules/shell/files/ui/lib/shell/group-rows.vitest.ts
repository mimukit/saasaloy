// Tests for ./group-rows.ts.

import { describe, expect, it } from "vitest";
import { groupRows } from "./group-rows";

const rows = [
  { id: "a", store: "North" },
  { id: "b", store: "South" },
  { id: "c", store: "North" },
  { id: "d", store: "East" },
  { id: "e", store: "South" },
];

describe(groupRows, () => {
  it("places each group where its first row falls, and keeps the order inside it", () => {
    expect(groupRows(rows, (row) => row.store)).toStrictEqual([
      { key: "North", rows: [rows[0], rows[2]] },
      { key: "South", rows: [rows[1], rows[4]] },
      { key: "East", rows: [rows[3]] },
    ]);
  });

  it("answers no groups for no rows", () => {
    expect(groupRows([], () => "x")).toStrictEqual([]);
  });
});
