// Tests for ./greeting.ts. This file is NOT in the descriptor's `files` list, so
// `add shell` never copies it into a project; it runs here under `pnpm test:modules`.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { firstNameOf, greeting, greetingFor } from "./greeting.ts";

describe("greetingFor", () => {
  it("says morning before noon, afternoon until 6 pm, evening after", () => {
    assert.equal(greetingFor(0), "Good morning");
    assert.equal(greetingFor(11), "Good morning");
    assert.equal(greetingFor(12), "Good afternoon");
    assert.equal(greetingFor(17), "Good afternoon");
    assert.equal(greetingFor(18), "Good evening");
    assert.equal(greetingFor(23), "Good evening");
  });
});

describe("firstNameOf", () => {
  it("takes the first word of a name", () => {
    assert.equal(firstNameOf("Nadia Rahman"), "Nadia");
    assert.equal(firstNameOf("  Nadia \t Rahman "), "Nadia");
    assert.equal(firstNameOf("nadia@example.com"), "nadia@example.com");
  });

  it("has no first name for a blank or missing name", () => {
    assert.equal(firstNameOf(""), undefined);
    assert.equal(firstNameOf("   "), undefined);
    assert.equal(firstNameOf(), undefined);
    assert.equal(firstNameOf(null), undefined);
  });
});

describe("greeting", () => {
  it("adds the first name when there is one", () => {
    assert.equal(greeting(14, "Nadia Rahman"), "Good afternoon, Nadia");
    assert.equal(greeting(8, ""), "Good morning");
  });
});
