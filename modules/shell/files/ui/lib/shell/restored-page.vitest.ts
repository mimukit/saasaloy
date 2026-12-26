// Tests for ./restored-page.ts.

import { describe, expect, it } from "vitest";
import { onRestoredPage } from "./restored-page";

// Node has no PageTransitionEvent, so a plain Event carries the one field the rule reads.
function pageshow(persisted: boolean): Event {
  return Object.assign(new Event("pageshow"), { persisted });
}

describe(onRestoredPage, () => {
  it("runs the listener for a page restored from the back-forward cache", () => {
    const target = new EventTarget();
    let runs = 0;
    onRestoredPage(() => {
      runs += 1;
    }, target);

    target.dispatchEvent(pageshow(true));

    expect(runs).toBe(1);
  });

  it("does not run the listener for a fresh page load", () => {
    const target = new EventTarget();
    let runs = 0;
    onRestoredPage(() => {
      runs += 1;
    }, target);

    target.dispatchEvent(pageshow(false));

    expect(runs).toBe(0);
  });

  it("stops listening once the returned function runs", () => {
    const target = new EventTarget();
    let runs = 0;
    const stop = onRestoredPage(() => {
      runs += 1;
    }, target);

    stop();
    target.dispatchEvent(pageshow(true));

    expect(runs).toBe(0);
  });
});
