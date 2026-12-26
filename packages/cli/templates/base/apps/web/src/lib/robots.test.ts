import { describe, expect, it } from "vitest";
import { robotsTxt } from "./robots";

describe("robots.txt", () => {
  it("allows every crawler and names the sitemap on the site's origin", () => {
    expect(robotsTxt(new URL("https://shop.test"))).toBe(
      "User-agent: *\nAllow: /\n\nSitemap: https://shop.test/sitemap.xml\n"
    );
  });
});
