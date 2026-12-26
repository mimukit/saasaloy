// Tests for the publish-time renderer: Tiptap JSON in, HTML out, in plain Node with no
// DOM.

import { describe, expect, it } from "vitest";
import { renderRichText } from "./renderer";

function linkDoc(href: string) {
  return {
    type: "doc" as const,
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Click ", marks: [] },
          {
            type: "text",
            text: "here",
            marks: [{ type: "link", attrs: { href } }],
          },
        ],
      },
    ],
  };
}

const imageUrl = (key: string) => `https://files.example.com/${key}`;

describe(renderRichText, () => {
  it("renders paragraphs, headings and marks", () => {
    const html = renderRichText(
      {
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: "Title" }],
          },
          {
            type: "paragraph",
            content: [
              { type: "text", text: "A " },
              { type: "text", text: "bold", marks: [{ type: "bold" }] },
              { type: "text", text: " word" },
            ],
          },
        ],
      },
      { imageUrl }
    );

    expect(html).toBe("<h2>Title</h2><p>A <strong>bold</strong> word</p>");
  });

  it("escapes text", () => {
    const html = renderRichText(
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "<script>x</script>" }],
          },
        ],
      },
      { imageUrl }
    );

    expect(html).toBe("<p>&lt;script&gt;x&lt;/script&gt;</p>");
  });

  it("keeps an https link", () => {
    const html = renderRichText(linkDoc("https://example.com/a?b=1&c=2"), {
      imageUrl,
    });

    expect(html).toBe(
      '<p>Click <a href="https://example.com/a?b=1&amp;c=2" rel="noopener noreferrer">here</a></p>'
    );
  });

  it("keeps a relative link with no rel", () => {
    const html = renderRichText(linkDoc("/blog/other"), { imageUrl });

    expect(html).toBe('<p>Click <a href="/blog/other">here</a></p>');
  });

  it("drops a javascript: link and keeps its text", () => {
    const html = renderRichText(linkDoc("javascript:alert(1)"), { imageUrl });

    expect(html).toBe("<p>Click here</p>");
    expect(html).not.toMatch(/javascript|<a/i);
  });

  it("drops a data: link hidden behind whitespace and case", () => {
    const html = renderRichText(linkDoc(" DaTa:text/html,<b>x</b>"), {
      imageUrl,
    });

    expect(html).toBe("<p>Click here</p>");
  });

  it("renders a media image through the image URL resolver", () => {
    const html = renderRichText(
      {
        type: "doc",
        content: [
          {
            type: "image",
            attrs: {
              storageKey: "t/default/public-uploads/o1/a b.png",
              alt: 'A "quoted" alt',
            },
          },
        ],
      },
      { imageUrl: (key) => `https://files.example.com/${key}` }
    );

    expect(html).toBe(
      '<img src="https://files.example.com/t/default/public-uploads/o1/a b.png" alt="A &quot;quoted&quot; alt" loading="lazy">'
    );
  });

  it("drops an image whose URL cannot be built", () => {
    const html = renderRichText(
      { type: "doc", content: [{ type: "image", attrs: { storageKey: "k" } }] },
      // oxlint-disable-next-line unicorn/no-useless-undefined -- the missing value is the case under test
      { imageUrl: () => undefined }
    );

    expect(html).toBe("");
  });

  it("drops an image with a javascript: src and no storage key", () => {
    const html = renderRichText(
      {
        type: "doc",
        content: [{ type: "image", attrs: { src: "javascript:alert(1)" } }],
      },
      { imageUrl }
    );

    expect(html).toBe("");
  });

  // The editor keeps an empty paragraph after a last block that is not a paragraph.
  const empty = { type: "paragraph" };
  const words = (text: string) => ({
    type: "paragraph",
    content: [{ type: "text", text }],
  });

  it("drops the empty paragraph the editor adds after a list or an image", () => {
    const list = {
      type: "bulletList",
      content: [{ type: "listItem", content: [words("One")] }],
    };

    expect(
      renderRichText({ type: "doc", content: [list, empty] }, { imageUrl })
    ).toBe("<ul><li><p>One</p></li></ul>");

    const image = { type: "image", attrs: { storageKey: "k" } };

    expect(
      renderRichText({ type: "doc", content: [image, empty] }, { imageUrl })
    ).toBe('<img src="https://files.example.com/k" alt="" loading="lazy">');
  });

  it("keeps an empty paragraph the author typed", () => {
    expect(
      renderRichText(
        { type: "doc", content: [words("A"), empty, words("B"), empty] },
        { imageUrl }
      )
    ).toBe("<p>A</p><p></p><p>B</p><p></p>");
  });

  it("renders an empty document as an empty string", () => {
    expect(renderRichText({ type: "doc" }, { imageUrl })).toBe("");
  });
});

describe("renderCollectionHtml", () => {
  it("renders the collection's first richText field", async () => {
    const { renderCollectionHtml } = await import("./renderer");
    const { blogCollection } = await import("./collections/blog");
    const html = renderCollectionHtml(
      blogCollection(),
      {
        body: {
          type: "doc",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "Body" }] },
          ],
        },
        excerpt: "Not this",
      },
      { imageUrl }
    );

    expect(html).toBe("<p>Body</p>");
  });

  it("renders an empty string when the field is empty or the collection has none", async () => {
    const { renderCollectionHtml } = await import("./renderer");
    const { blogCollection } = await import("./collections/blog");
    const { defineCollection } = await import("./define");
    const { slug, text } = await import("./fields");

    expect(renderCollectionHtml(blogCollection(), {}, { imageUrl })).toBe("");

    const plain = defineCollection({
      name: "notes",
      label: "Notes",
      singular: "Note",
      fields: { title: text({ label: "Title" }), slug: slug() },
    });

    expect(renderCollectionHtml(plain, {}, { imageUrl })).toBe("");
  });
});
