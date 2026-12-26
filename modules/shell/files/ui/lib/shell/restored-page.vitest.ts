// Tests for ./restored-page.ts. This file is NOT in the descriptor's `files` list, so
// `add shell` never copies it into a project; it runs here under `pnpm test:modules`.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { onRestoredPage } from "./restored-page.ts";

// Node has no PageTransitionEvent, so a plain Event carries the one field the rule reads.
function pageshow(persisted: boolean): Event {
  return Object.assign(new Event("pageshow"), { persisted });
}

describe("onRestoredPage", () => {
  it("runs the listener for a page restored from the back-forward cache", () => {
    const target = new EventTarget();
    let runs = 0;
    onRestoredPage(() => {
      runs += 1;
    }, target);

    target.dispatchEvent(pageshow(true));

    assert.equal(runs, 1);
  });

  it("does not run the listener for a fresh page load", () => {
    const target = new EventTarget();
    let runs = 0;
    onRestoredPage(() => {
      runs += 1;
    }, target);

    target.dispatchEvent(pageshow(false));

    assert.equal(runs, 0);
  });

  it("stops listening once the returned function runs", () => {
    const target = new EventTarget();
    let runs = 0;
    const stop = onRestoredPage(() => {
      runs += 1;
    }, target);

    stop();
    target.dispatchEvent(pageshow(true));

    assert.equal(runs, 0);
  });
});
