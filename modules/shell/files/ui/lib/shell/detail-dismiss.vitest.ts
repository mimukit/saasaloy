// Tests for ./detail-dismiss.ts. This file is NOT in the descriptor's `files` list, so
// `add shell` never copies it into a user's project. Run them with `pnpm test:modules`.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dismissesDetail } from "./detail-dismiss.ts";

/** A stand-in element that sits inside one element matching `ancestor`, or in none. */
const inside = (ancestor?: string) => ({
  closest: (selector: string) =>
    ancestor !== undefined && selector.split(", ").includes(ancestor)
      ? {}
      : null,
});

const column = { contains: (node: string | null) => node === "list text" };

describe("dismissesDetail", () => {
  it("closes on empty space in the list column", () => {
    assert.equal(dismissesDetail(inside(), column, null), true);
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
      assert.equal(dismissesDetail(inside(ancestor), column, null), false);
    });
  }

  it("keeps the panel when the click ended a text selection in the list", () => {
    assert.equal(
      dismissesDetail(inside(), column, {
        isCollapsed: false,
        anchorNode: "list text",
      }),
      false
    );
  });

  it("closes when the selection is empty or sits outside the list", () => {
    assert.equal(
      dismissesDetail(inside(), column, {
        isCollapsed: true,
        anchorNode: "list text",
      }),
      true
    );
    assert.equal(
      dismissesDetail(inside(), column, {
        isCollapsed: false,
        anchorNode: "panel text",
      }),
      true
    );
  });
});
