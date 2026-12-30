import { describe, expect, it } from "vitest";
import { isForUser, screenOf } from "./push-target";

describe(isForUser, () => {
  it("accepts a push for the signed-in user only", () => {
    expect(isForUser({ recipientId: "ana" }, "ana")).toBeTruthy();
    expect(isForUser({ recipientId: "ana" }, "ben")).toBeFalsy();
  });

  it("refuses every push while nobody is signed in", () => {
    expect(isForUser({ recipientId: "ana" }, null)).toBeFalsy();
    expect(isForUser({}, null)).toBeFalsy();
  });

  it("refuses a push that names no recipient", () => {
    expect(isForUser({}, "ana")).toBeFalsy();
    expect(isForUser(null, "ana")).toBeFalsy();
  });
});

describe(screenOf, () => {
  it("reads a screen path", () => {
    expect(screenOf({ url: "/notifications?open=n1" })).toBe(
      "/notifications?open=n1"
    );
  });

  it.each([
    "https://evil.example/",
    "//evil.example/",
    "/\\evil.example",
    "notifications",
    "",
    7,
    undefined,
  ])("refuses %s", (url) => {
    expect(screenOf({ url })).toBeNull();
  });
});
