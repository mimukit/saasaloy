// Tests for ./notification-href.ts. The project gets the same rule checked through
// `notify` in `./notify.test.ts`.

import { describe, expect, it } from "vitest";
import { isAppPath } from "./notification-href";

describe(isAppPath, () => {
  it("accepts an app-relative path, with a query and a hash", () => {
    expect(isAppPath("/")).toBeTruthy();
    expect(isAppPath("/settings/billing")).toBeTruthy();
    expect(isAppPath("/files?tab=shared#top")).toBeTruthy();
  });

  it("refuses a full URL", () => {
    expect(isAppPath("https://evil.example/")).toBeFalsy();
    expect(isAppPath("javascript:alert(1)")).toBeFalsy();
  });

  it("refuses a protocol-relative URL", () => {
    expect(isAppPath("//evil.example/")).toBeFalsy();
  });

  it("refuses a backslash a browser may read as a slash", () => {
    expect(isAppPath("/\\evil.example/")).toBeFalsy();
  });

  it("refuses a relative path and an empty string", () => {
    expect(isAppPath("settings")).toBeFalsy();
    expect(isAppPath("")).toBeFalsy();
  });
});
