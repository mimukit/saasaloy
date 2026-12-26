// Tests for ./notification-href.ts. The project gets the same rule checked through
// `notify` in `./notify.test.ts`.

import { describe, expect, it } from "vitest";
import { isAppPath } from "./notification-href";

describe(isAppPath, () => {
  it("accepts an app-relative path, with a query and a hash", () => {
    expect(isAppPath("/")).toBe(true);
    expect(isAppPath("/settings/billing")).toBe(true);
    expect(isAppPath("/files?tab=shared#top")).toBe(true);
  });

  it("refuses a full URL", () => {
    expect(isAppPath("https://evil.example/")).toBe(false);
    expect(isAppPath("javascript:alert(1)")).toBe(false);
  });

  it("refuses a protocol-relative URL", () => {
    expect(isAppPath("//evil.example/")).toBe(false);
  });

  it("refuses a backslash a browser may read as a slash", () => {
    expect(isAppPath("/\\evil.example/")).toBe(false);
  });

  it("refuses a relative path and an empty string", () => {
    expect(isAppPath("settings")).toBe(false);
    expect(isAppPath("")).toBe(false);
  });
});
