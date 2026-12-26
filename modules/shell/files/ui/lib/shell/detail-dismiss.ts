// The outside-click rule of containers/shell/page-layout.tsx, JSX-free so `node --test` can
// load it.

import { INTERACTIVE_SELECTOR } from "../../blocks/shell/data-table-highlight";

/**
 * What a click in the list column may land on without closing the panel: a control, which
 * has its own job, a label, which presses one, a scrollbar, and an element that opens the
 * panel itself.
 */
const KEEPS_DETAIL_SELECTOR = [
  INTERACTIVE_SELECTOR,
  "label",
  '[data-slot="scroll-area-scrollbar"]',
  "[data-detail-trigger]",
].join(", ");

/** The part of a clicked element the rule reads, so a test can pass a plain object. */
export interface ClickTarget {
  closest: (selector: string) => unknown;
}

/** The part of the document's selection the rule reads. */
export interface ClickSelection<T> {
  isCollapsed: boolean;
  anchorNode: T | null;
}

/**
 * Whether a click on `target`, inside the list `column`, closes the open detail panel.
 *
 * A drag that selects text in the list also ends in a click, and it keeps the panel. Text
 * selected elsewhere, such as in the panel itself, does not count.
 */
export function dismissesDetail<T>(
  target: ClickTarget,
  column: { contains: (node: T | null) => boolean } | null,
  selection: ClickSelection<T> | null
): boolean {
  if (target.closest(KEEPS_DETAIL_SELECTOR) !== null) {
    return false;
  }
  return !(
    selection !== null &&
    !selection.isCollapsed &&
    column?.contains(selection.anchorNode) === true
  );
}
