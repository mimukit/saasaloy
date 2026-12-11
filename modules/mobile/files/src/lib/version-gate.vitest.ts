import { describe, expect, it } from "vitest";
import {
  gateState,
  isBuildSupported,
  parseBuildNumber,
  storeUrl,
} from "./version-gate";

describe(parseBuildNumber, () => {
  it("reads a build number", () => {
    expect(parseBuildNumber("12")).toBe(12);
    expect(parseBuildNumber(" 7 ")).toBe(7);
  });

  it("is null for no build number", () => {
    expect(parseBuildNumber(null)).toBeNull();
    expect(parseBuildNumber()).toBeNull();
    expect(parseBuildNumber("")).toBeNull();
  });

  it("is null for a value that is not a whole number", () => {
    expect(parseBuildNumber("1.0.0")).toBeNull();
    expect(parseBuildNumber("-3")).toBeNull();
    expect(parseBuildNumber("12a")).toBeNull();
  });
});

describe(isBuildSupported, () => {
  it("accepts a build at the minimum", () => {
    expect(isBuildSupported(7, 7)).toBeTruthy();
  });

  it("accepts a build above the minimum", () => {
    expect(isBuildSupported(8, 7)).toBeTruthy();
  });

  it("refuses a build below the minimum", () => {
    expect(isBuildSupported(6, 7)).toBeFalsy();
  });
});

describe(gateState, () => {
  it("asks for an update below the minimum", () => {
    expect(gateState(6, 7)).toBe("update-required");
  });

  it("lets a supported build run", () => {
    expect(gateState(7, 7)).toBe("supported");
    expect(gateState(1, 0)).toBe("supported");
  });

  it("fails open when the api did not answer", () => {
    expect(gateState(6, null)).toBe("supported");
  });

  it("fails open when the build number is unknown", () => {
    expect(gateState(null, 7)).toBe("supported");
  });
});

describe(storeUrl, () => {
  it("opens the Play Store listing on Android", () => {
    expect(storeUrl("android", "com.example.myapp")).toBe(
      "market://details?id=com.example.myapp"
    );
  });

  it("has no link without an application id", () => {
    expect(storeUrl("android", null)).toBeNull();
  });

  it("has no link on iOS", () => {
    expect(storeUrl("ios", "com.example.myapp")).toBeNull();
  });
});
