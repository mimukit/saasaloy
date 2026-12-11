// Tests for ./version-gate.ts. Not shipped: see ./session-storage.test.ts.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  gateState,
  isBuildSupported,
  parseBuildNumber,
  storeUrl,
} from "./version-gate.ts";

describe("parseBuildNumber", () => {
  it("reads a build number", () => {
    assert.equal(parseBuildNumber("12"), 12);
    assert.equal(parseBuildNumber(" 7 "), 7);
  });

  it("is null for no build number", () => {
    assert.equal(parseBuildNumber(null), null);
    assert.equal(parseBuildNumber(), null);
    assert.equal(parseBuildNumber(""), null);
  });

  it("is null for a value that is not a whole number", () => {
    assert.equal(parseBuildNumber("1.0.0"), null);
    assert.equal(parseBuildNumber("-3"), null);
    assert.equal(parseBuildNumber("12a"), null);
  });
});

describe("isBuildSupported", () => {
  it("accepts a build at the minimum", () => {
    assert.equal(isBuildSupported(7, 7), true);
  });

  it("accepts a build above the minimum", () => {
    assert.equal(isBuildSupported(8, 7), true);
  });

  it("refuses a build below the minimum", () => {
    assert.equal(isBuildSupported(6, 7), false);
  });
});

describe("gateState", () => {
  it("asks for an update below the minimum", () => {
    assert.equal(gateState(6, 7), "update-required");
  });

  it("lets a supported build run", () => {
    assert.equal(gateState(7, 7), "supported");
    assert.equal(gateState(1, 0), "supported");
  });

  it("fails open when the api did not answer", () => {
    assert.equal(gateState(6, null), "supported");
  });

  it("fails open when the build number is unknown", () => {
    assert.equal(gateState(null, 7), "supported");
  });
});

describe("storeUrl", () => {
  it("opens the Play Store listing on Android", () => {
    assert.equal(
      storeUrl("android", "com.example.myapp"),
      "market://details?id=com.example.myapp"
    );
  });

  it("has no link without an application id", () => {
    assert.equal(storeUrl("android", null), null);
  });

  it("has no link on iOS", () => {
    assert.equal(storeUrl("ios", "com.example.myapp"), null);
  });
});
