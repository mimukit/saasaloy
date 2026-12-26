// Tests for ./detail-dismiss.ts.

import { describe, expect, it } from "vitest";
import { dismissesDetail } from "./detail-dismiss";

/** A stand-in element that sits inside one element matching `ancestor`, or in none. */
const inside = (ancestor?: string) => ({
  closest: (selector: string) =>
    ancestor !== undefined && selector.split(", ").includes(ancestor)
      ? {}
      : null,
});

const column = { contains: (node: string | null) => node === "list text" };

describe(dismissesDetail, () => {
  it("closes on empty space in the list column", () => {
    expect(dismissesDetail(inside(), column, null)).toBeTruthy();
  });

  for (const ancestor of [
    "button",
    "a[href]",
    "input",
    "label",
    '[role="combobox"]',
    '[data-slot="scroll-area-scrollbar"]',
    "[data-detail-trigger]",
  ]) {
    it(`keeps the panel on a click inside ${ancestor}`, () => {
      expect(dismissesDetail(inside(ancestor), column, null)).toBeFalsy();
    });
  }

  it("keeps the panel when the click ended a text selection in the list", () => {
    expect(
      dismissesDetail(inside(), column, {
        isCollapsed: false,
        anchorNode: "list text",
      })
    ).toBeFalsy();
  });

  it("closes when the selection is empty or sits outside the list", () => {
    expect(
      dismissesDetail(inside(), column, {
        isCollapsed: true,
        anchorNode: "list text",
      })
    ).toBeTruthy();
    expect(
      dismissesDetail(inside(), column, {
        isCollapsed: false,
        anchorNode: "panel text",
      })
    ).toBeTruthy();
  });
});
