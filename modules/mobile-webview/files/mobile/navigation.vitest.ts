import { describe, expect, it } from "vitest";
import {
  chooseNavigation,
  chooseRequest,
  isOrigin,
  pageUrl,
} from "./navigation";

const origin = "https://app.x.com";
const rules = { navigationOrigins: ["https://pay.example"], origin };

describe(isOrigin, () => {
  it("accepts any page of the origin", () => {
    expect(isOrigin("https://app.x.com/orders?id=1#top", origin)).toBe(true);
    expect(isOrigin("https://app.x.com:443/", origin)).toBe(true);
  });

  it.each([
    "https://app.x.com.evil.example/",
    "https://app.x.com@evil.example/",
    "https://evil.example/https://app.x.com/",
    "http://app.x.com/",
    "https://app.x.com:8443/",
    "https://x.com/",
    "blob:https://app.x.com/1",
    "null",
    "",
  ])("refuses %s", (url) => {
    expect(isOrigin(url, origin)).toBe(false);
  });
});

describe(chooseNavigation, () => {
  it.each([
    ["https://app.x.com/orders", "inside"],
    ["https://pay.example/checkout", "inside"],
    ["about:blank", "inside"],
    ["https://pay.example.evil.example/", "browser"],
    ["https://other.example/", "browser"],
    ["mailto:help@x.com", "browser"],
    ["tel:+8801700000000", "browser"],
    ["intent://scan/#Intent;scheme=zxing;end", "refuse"],
    ["javascript:alert(1)", "refuse"],
    ["file:///data/data/app/secret", "refuse"],
    ["data:text/html,hi", "refuse"],
    ["not a url", "refuse"],
  ])("%s goes %s", (url, choice) => {
    expect(chooseNavigation(url, rules)).toBe(choice);
  });
});

describe(chooseRequest, () => {
  it("holds a page to the rules, also when Android sends no frame flag", () => {
    const url = "https://other.example/";

    expect(chooseRequest({ url }, rules)).toBe("browser");
    expect(chooseRequest({ isTopFrame: true, url }, rules)).toBe("browser");
    expect(chooseRequest({ url: "intent://scan" }, rules)).toBe("refuse");
  });

  it("lets an iframe load, which only iOS asks about", () => {
    expect(
      chooseRequest({ isTopFrame: false, url: "https://other.example/" }, rules)
    ).toBe("inside");
  });
});

describe(pageUrl, () => {
  it("opens a path of the origin", () => {
    expect(pageUrl(origin)).toBe("https://app.x.com/");
    expect(pageUrl(origin, "/orders?id=1")).toBe(
      "https://app.x.com/orders?id=1"
    );
  });

  it.each(["//evil.example/", "/\\evil.example/", "https://evil.example/", ""])(
    "opens the home page for %s",
    (path) => {
      expect(pageUrl(origin, path)).toBe("https://app.x.com/");
    }
  );
});
