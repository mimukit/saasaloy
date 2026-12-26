// Tests for the link rule both the editor and the renderer apply.

import { describe, expect, it } from "vitest";
import { isSafeHref } from "./links";

describe(isSafeHref, () => {
  it("accepts http, https, mailto and tel", () => {
    for (const href of [
      "http://example.com",
      "https://example.com/a?b=c#d",
      "HTTPS://EXAMPLE.COM",
      "mailto:team@example.com",
      "tel:+8801700000000",
    ]) {
      expect(isSafeHref(href), href).toBeTruthy();
    }
  });

  it("accepts relative URLs", () => {
    for (const href of [
      "/blog/hello",
      "#intro",
      "?page=2",
      "./a",
      "../b",
      "about",
    ]) {
      expect(isSafeHref(href), href).toBeTruthy();
    }
  });

  it("refuses javascript, data, vbscript and file URLs", () => {
    for (const href of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      " javascript:alert(1)",
      "java\tscript:alert(1)",
      "java\nscript:alert(1)",
      "\u0000javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
    ]) {
      expect(isSafeHref(href), JSON.stringify(href)).toBeFalsy();
    }
  });

  it("refuses protocol-relative URLs and empty values", () => {
    for (const href of [
      "//evil.example",
      "/\\evil.example",
      "\\/evil.example",
      "\\\\evil.example",
      "",
      "   ",
      undefined,
      null,
    ]) {
      expect(isSafeHref(href), JSON.stringify(href)).toBeFalsy();
    }
  });
});
