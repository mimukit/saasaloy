// Tests for the rules the public blog pages share: dates, the "Updated" line, the page
// number, the pager and the meta tags.

import { describe, expect, it } from "vitest";
import {
  formatPostDate,
  pageMeta,
  pagination,
  parsePageParam,
  postPath,
  showUpdated,
} from "./public-page";

describe(formatPostDate, () => {
  it("writes the day, the month name and the year", () => {
    expect(formatPostDate("2026-10-12T09:00:00.000Z")).toBe("12 October 2026");
  });

  it("reads the date in UTC, so a late-evening publish keeps its day", () => {
    expect(formatPostDate("2026-10-12T23:30:00.000Z")).toBe("12 October 2026");
  });
});

describe(showUpdated, () => {
  it("hides the line when the live revision is the first publish", () => {
    expect(
      showUpdated("2026-10-12T09:00:00.000Z", "2026-10-12T09:00:00.120Z")
    ).toBeFalsy();
  });

  it("hides the line for a republish on the same day", () => {
    expect(
      showUpdated("2026-10-12T09:00:00.000Z", "2026-10-12T17:00:00.000Z")
    ).toBeFalsy();
  });

  it("shows the line when the live revision is from a later day", () => {
    expect(
      showUpdated("2026-10-12T09:00:00.000Z", "2026-11-05T08:00:00.000Z")
    ).toBeTruthy();
  });
});

describe(parsePageParam, () => {
  it("reads no parameter as page 1", () => {
    expect(parsePageParam(null)).toBe(1);
  });

  it("reads a positive whole number", () => {
    expect(parsePageParam("3")).toBe(3);
  });

  it("refuses zero, negatives, decimals, padding and words", () => {
    for (const raw of ["0", "-1", "1.5", "01", " 2", "two", ""]) {
      expect(parsePageParam(raw), raw).toBeUndefined();
    }
  });
});

describe(postPath, () => {
  it("joins the base path and the encoded slug", () => {
    expect(postPath("/blog", "hello-world")).toBe("/blog/hello-world");
    expect(postPath("/blog/", "a b")).toBe("/blog/a%20b");
  });
});

describe(pagination, () => {
  it("is absent with one page", () => {
    expect(pagination({ basePath: "/blog", page: 1, pageCount: 1 })).toBeNull();
  });

  it("offers Older only on the first page", () => {
    expect(
      pagination({ basePath: "/blog", page: 1, pageCount: 3 })
    ).toStrictEqual({
      label: "Page 1 of 3",
      newer: null,
      older: "/blog?page=2",
    });
  });

  it("points Newer at the bare base path from page 2", () => {
    expect(
      pagination({ basePath: "/blog", page: 2, pageCount: 3 })
    ).toStrictEqual({
      label: "Page 2 of 3",
      newer: "/blog",
      older: "/blog?page=3",
    });
  });

  it("offers Newer only on the last page", () => {
    expect(
      pagination({ basePath: "/blog", page: 3, pageCount: 3 })
    ).toStrictEqual({
      label: "Page 3 of 3",
      newer: "/blog?page=2",
      older: null,
    });
  });
});

describe(pageMeta, () => {
  const entry = {
    title: "Hello",
    excerpt: "An excerpt.",
    seo: { metaTitle: "Hello", metaDescription: "An excerpt.", ogImage: null },
  };

  it("uses the api's resolved SEO strings", () => {
    expect(
      pageMeta(
        {
          ...entry,
          seo: {
            metaTitle: "Custom",
            metaDescription: "Custom description",
            ogImage: { url: "https://cdn.test/k.png" },
          },
        },
        "https://example.com"
      )
    ).toStrictEqual({
      title: "Custom",
      description: "Custom description",
      image: "https://cdn.test/k.png",
    });
  });

  it("falls back to the title and the excerpt when the SEO strings are blank", () => {
    expect(
      pageMeta(
        {
          ...entry,
          seo: { metaTitle: " ", metaDescription: "", ogImage: null },
        },
        "https://example.com"
      )
    ).toStrictEqual({
      title: "Hello",
      description: "An excerpt.",
      image: null,
    });
  });

  it("makes a relative image URL absolute against the site", () => {
    const meta = pageMeta(
      {
        ...entry,
        seo: {
          ...entry.seo,
          ogImage: { url: "/files/public/k.png" },
        },
      },
      "https://example.com"
    );

    expect(meta.image).toBe("https://example.com/files/public/k.png");
  });

  it("has no image when the image has no URL", () => {
    const meta = pageMeta(
      {
        ...entry,
        seo: { ...entry.seo, ogImage: { url: null } },
      },
      "https://example.com"
    );

    expect(meta.image).toBeNull();
  });
});
