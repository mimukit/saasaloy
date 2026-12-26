// Tests for ./device.ts.

import { describe, expect, it } from "vitest";
import { deviceLabel } from "./device";

const MAC_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const WINDOWS_EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
const LINUX_HEADLESS_CHROME =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36";
const ANDROID_FIREFOX =
  "Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0";

describe(deviceLabel, () => {
  it("names the browser and the system", () => {
    expect(deviceLabel(MAC_CHROME)).toStrictEqual({
      label: "Chrome on macOS",
      mobile: false,
    });
    expect(deviceLabel(WINDOWS_EDGE)).toStrictEqual({
      label: "Edge on Windows",
      mobile: false,
    });
  });

  it("names headless Chrome as Chrome, though it also says Safari", () => {
    expect(deviceLabel(LINUX_HEADLESS_CHROME)).toStrictEqual({
      label: "Chrome on Linux",
      mobile: false,
    });
  });

  it("marks a phone as mobile, though it also says Mac OS X or Linux", () => {
    expect(deviceLabel(IPHONE_SAFARI)).toStrictEqual({
      label: "Safari on iOS",
      mobile: true,
    });
    expect(deviceLabel(ANDROID_FIREFOX)).toStrictEqual({
      label: "Firefox on Android",
      mobile: true,
    });
  });

  it("falls back to what it knows, and never guesses", () => {
    expect(deviceLabel("curl/8.5.0")).toStrictEqual({
      label: "Unknown device",
      mobile: false,
    });
    expect(deviceLabel(null)).toStrictEqual({
      label: "Unknown device",
      mobile: false,
    });
    expect(deviceLabel("Mozilla/5.0 (X11; Linux x86_64)").label).toBe("Linux");
  });
});
