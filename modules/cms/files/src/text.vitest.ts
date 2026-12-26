// Tests for the plain-text helpers behind the excerpt and SEO fallbacks.

import { describe, expect, it } from "vitest";
import { excerptOf, plainText, seoFallbacks } from "./text";

function paragraph(text: string) {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

describe(plainText, () => {
  it("joins block text with spaces and skips images", () => {
    const doc = {
      type: "doc" as const,
      content: [
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "Intro" }],
        },
        paragraph("One"),
        { type: "image", attrs: { storageKey: "k" } },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Two " },
            { type: "text", text: "bold", marks: [{ type: "bold" }] },
          ],
        },
      ],
    };

    expect(plainText(doc)).toBe("Intro One Two bold");
  });

  it("returns an empty string for an empty or missing document", () => {
    expect(plainText({ type: "doc" })).toBe("");
    // oxlint-disable-next-line unicorn/no-useless-undefined -- the missing value is the case under test
    expect(plainText(undefined)).toBe("");
  });
});

describe(excerptOf, () => {
  const long = "word ".repeat(60).trim();
  const doc = { type: "doc" as const, content: [paragraph(long)] };

  it("uses the manual excerpt when it has text", () => {
    expect(excerptOf({ excerpt: "  Mine  ", body: doc })).toBe("Mine");
  });

  it("falls back to the first 160 characters of the body", () => {
    const result = excerptOf({ excerpt: "", body: doc });

    expect.assert(
      result.length <= 160 && result.length > 150,
      String(result.length)
    );
    expect(result.endsWith("…")).toBeTruthy();
    expect(long.startsWith(result.slice(0, -1).trimEnd())).toBeTruthy();
  });

  it("keeps a short body whole", () => {
    expect(
      excerptOf({ body: { type: "doc", content: [paragraph("Short.")] } })
    ).toBe("Short.");
  });
});

describe(seoFallbacks, () => {
  const cover = { objectId: "o1", key: "k1", alt: "Cover" };

  it("falls back to the title, the excerpt and the cover", () => {
    expect(
      seoFallbacks({ title: "Hello", excerpt: "About it", cover })
    ).toStrictEqual({
      metaTitle: "Hello",
      metaDescription: "About it",
      ogImage: cover,
    });
  });

  it("prefers the SEO overrides", () => {
    const og = { objectId: "o2", key: "k2" };

    expect(
      seoFallbacks({
        title: "Hello",
        excerpt: "About it",
        cover,
        seo: { metaTitle: "T", metaDescription: "D", ogImage: og },
      })
    ).toStrictEqual({ metaTitle: "T", metaDescription: "D", ogImage: og });
  });

  it("treats blank overrides as empty", () => {
    expect(
      seoFallbacks({ title: "Hello", excerpt: "", seo: { metaTitle: " " } })
        .metaTitle
    ).toBe("Hello");
    expect(seoFallbacks({ title: "Hello", excerpt: "" }).ogImage).toBeNull();
  });
});
