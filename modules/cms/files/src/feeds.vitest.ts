// Tests for the RSS 2.0 and sitemap builders behind /blog/rss.xml and /blog/sitemap.xml.

import { describe, expect, it } from "vitest";
import { buildRss, buildSitemap, escapeXml, rfc822 } from "./feeds";

const CHANNEL = {
  title: "Blog",
  description: "The latest posts.",
  link: "https://example.com/blog",
  feedUrl: "https://example.com/blog/rss.xml",
  language: "en",
};

describe(escapeXml, () => {
  it("escapes the five XML specials", () => {
    expect(escapeXml(`a & b < c > d " e ' f`)).toBe(
      "a &amp; b &lt; c &gt; d &quot; e &apos; f"
    );
  });

  it("drops characters XML 1.0 cannot carry", () => {
    expect(escapeXml("a\u0000b\u0008c\u000Bd\tok\n")).toBe("abcd\tok\n");
  });
});

describe(rfc822, () => {
  it("formats a date as an RFC 822 date in GMT", () => {
    expect(rfc822("2026-10-12T09:05:00.000Z")).toBe(
      "Mon, 12 Oct 2026 09:05:00 GMT"
    );
  });
});

describe(buildRss, () => {
  const items = [
    {
      title: "Tom & Jerry <3",
      link: "https://example.com/blog/tom",
      description: 'A "quoted" excerpt.',
      pubDate: "2026-10-12T09:00:00.000Z",
    },
    {
      title: "Older",
      link: "https://example.com/blog/older",
      description: "Older post.",
      pubDate: "2026-09-01T00:00:00.000Z",
    },
  ];
  const xml = buildRss({ ...CHANNEL, items });

  it("starts with the XML declaration and an RSS 2.0 root", () => {
    expect(
      xml.startsWith(
        '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"'
      )
    ).toBeTruthy();
    expect(xml).toMatch(/<\/rss>\n?$/);
  });

  it("carries the required channel elements", () => {
    expect(xml).toMatch(/<channel>\s*<title>Blog<\/title>/);
    expect(xml).toMatch(/<link>https:\/\/example\.com\/blog<\/link>/);
    expect(xml).toMatch(/<description>The latest posts\.<\/description>/);
    expect(xml).toMatch(/<language>en<\/language>/);
  });

  it("links itself with atom:link rel=self", () => {
    expect(xml).toMatch(/xmlns:atom="http:\/\/www\.w3\.org\/2005\/Atom"/);
    expect(xml).toMatch(
      /<atom:link href="https:\/\/example\.com\/blog\/rss\.xml" rel="self" type="application\/rss\+xml"\/>/
    );
  });

  it("dates the channel from its newest item", () => {
    expect(xml).toMatch(
      /<lastBuildDate>Mon, 12 Oct 2026 09:00:00 GMT<\/lastBuildDate>/
    );
  });

  it("writes one escaped item per post with a permalink guid", () => {
    expect(xml.match(/<item>/g)?.length).toBe(2);
    expect(xml).toMatch(/<title>Tom &amp; Jerry &lt;3<\/title>/);
    expect(xml).toMatch(
      /<description>A &quot;quoted&quot; excerpt\.<\/description>/
    );
    expect(xml).toMatch(
      /<guid isPermaLink="true">https:\/\/example\.com\/blog\/tom<\/guid>/
    );
    expect(xml).toMatch(/<pubDate>Mon, 12 Oct 2026 09:00:00 GMT<\/pubDate>/);
  });

  it("writes a valid empty channel with no lastBuildDate", () => {
    const empty = buildRss({ ...CHANNEL, items: [] });

    expect(empty).not.toMatch(/<item>/);
    expect(empty).not.toMatch(/lastBuildDate/);
    expect(empty).toMatch(/<\/channel>/);
  });
});

describe(buildSitemap, () => {
  it("writes a urlset with one url per page, lastmod as a W3C date", () => {
    const xml = buildSitemap([
      { loc: "https://example.com/blog" },
      {
        loc: "https://example.com/blog/a?x=1&y=2",
        lastmod: "2026-10-12T09:00:00.000Z",
      },
    ]);

    expect(
      xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n')
    ).toBeTruthy();
    expect(xml).toMatch(
      /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/
    );
    expect(xml.match(/<url>/g)?.length).toBe(2);
    expect(xml).toMatch(
      /<loc>https:\/\/example\.com\/blog\/a\?x=1&amp;y=2<\/loc>/
    );
    expect(xml).toMatch(/<lastmod>2026-10-12T09:00:00\.000Z<\/lastmod>/);
    expect(xml).toMatch(
      /<url>\s*<loc>https:\/\/example\.com\/blog<\/loc>\s*<\/url>/
    );
  });
});
