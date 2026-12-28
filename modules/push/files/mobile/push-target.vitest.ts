import { describe, expect, it } from "vitest";
import { isForUser, linkFor, screenOf } from "./push-target";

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

describe(linkFor, () => {
  const push = {
    href: "/orders/42",
    notificationId: "n1",
    recipientId: "ana",
    url: "/notifications?open=n1",
  };

  it("opens the notification's own page", () => {
    expect(linkFor(push, "ana")).toStrictEqual({
      notificationId: "n1",
      path: "/orders/42",
      userId: "ana",
    });
  });

  it("falls back to the url of a push with no page", () => {
    expect(
      linkFor({ recipientId: "ana", url: "/settings" }, "ana")
    ).toStrictEqual({ notificationId: null, path: "/settings", userId: "ana" });
  });

  it("opens nothing for another person, or for nobody", () => {
    expect(linkFor(push, "ben")).toBeNull();
    expect(linkFor(push, null)).toBeNull();
  });

  it.each(["https://evil.example/", "//evil.example/", "/\\evil.example", 7])(
    "refuses %s, and does not fall back",
    (href) => {
      expect(linkFor({ ...push, href }, "ana")).toBeNull();
    }
  );
});
