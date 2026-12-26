// Tests for ./device.ts. This file is NOT in the descriptor's `scaffolds[].files` list, so
// `add app` never copies it into a user's project. Run it with `pnpm test:modules`.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deviceLabel } from "./device.ts";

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

describe("deviceLabel", () => {
  it("names the browser and the system", () => {
    assert.deepEqual(deviceLabel(MAC_CHROME), {
      label: "Chrome on macOS",
      mobile: false,
    });
    assert.deepEqual(deviceLabel(WINDOWS_EDGE), {
      label: "Edge on Windows",
      mobile: false,
    });
  });

  it("names headless Chrome as Chrome, though it also says Safari", () => {
    assert.deepEqual(deviceLabel(LINUX_HEADLESS_CHROME), {
      label: "Chrome on Linux",
      mobile: false,
    });
  });

  it("marks a phone as mobile, though it also says Mac OS X or Linux", () => {
    assert.deepEqual(deviceLabel(IPHONE_SAFARI), {
      label: "Safari on iOS",
      mobile: true,
    });
    assert.deepEqual(deviceLabel(ANDROID_FIREFOX), {
      label: "Firefox on Android",
      mobile: true,
    });
  });

  it("falls back to what it knows, and never guesses", () => {
    assert.deepEqual(deviceLabel("curl/8.5.0"), {
      label: "Unknown device",
      mobile: false,
    });
    assert.deepEqual(deviceLabel(null), {
      label: "Unknown device",
      mobile: false,
    });
    assert.equal(deviceLabel("Mozilla/5.0 (X11; Linux x86_64)").label, "Linux");
  });
});
