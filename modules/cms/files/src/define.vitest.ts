// Tests for the collection registry and the field builders.

import { describe, expect, it } from "vitest";
import { defineCms, defineCollection } from "./define";
import { media, richText, seo, slug, slugify, text } from "./fields";
import { blogCollection } from "./collections/blog";

const DOC = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }],
};

function pages() {
  return defineCollection({
    name: "pages",
    label: "Pages",
    singular: "Page",
    fields: {
      title: text({ label: "Title", required: true }),
      slug: slug(),
      body: richText({ label: "Body" }),
    },
  });
}

describe("field builders", () => {
  it("text checks required and length", () => {
    const field = text({ label: "Title", required: true, maxLength: 5 });

    expect(field.kind).toBe("text");
    expect(field.schema.safeParse("Hello").success).toBeTruthy();
    expect(field.schema.safeParse("").success).toBeFalsy();
    expect(field.schema.safeParse("Too long").success).toBeFalsy();

    const optional = text({ label: "Note" }).schema;

    // oxlint-disable-next-line unicorn/no-useless-undefined -- the missing value is the case under test
    expect(optional.safeParse(undefined).success).toBeTruthy();
  });

  it("slug accepts lower-case kebab and refuses the rest", () => {
    const field = slug();

    expect(field.kind).toBe("slug");
    expect(field.from).toBe("title");
    expect(field.schema.safeParse("hello-world-2").success).toBeTruthy();

    for (const bad of ["Hello", "hello world", "-a", "a-", "a--b", "", "a/b"]) {
      expect(field.schema.safeParse(bad).success, bad).toBeFalsy();
    }
  });

  it("slugify turns a title into a slug the slug field accepts", () => {
    expect(slugify("  Hello, World! Ünïcode — 2026 ")).toBe(
      "hello-world-unicode-2026"
    );
    expect(
      slug().schema.safeParse(slugify("Ship it: v2.0")).success
    ).toBeTruthy();
  });

  it("richText accepts a Tiptap doc and refuses anything else", () => {
    const field = richText({ label: "Body", required: true });

    expect(field.schema.safeParse(DOC).success).toBeTruthy();
    expect(field.schema.safeParse("<p>Hi</p>").success).toBeFalsy();
    expect(field.schema.safeParse({ type: "paragraph" }).success).toBeFalsy();
    // oxlint-disable-next-line unicorn/no-useless-undefined -- the missing value is the case under test
    expect(field.schema.safeParse(undefined).success).toBeFalsy();
  });

  it("media holds a storage key and alt text, and may be empty when optional", () => {
    const field = media({ label: "Cover" });
    const image = {
      objectId: "o1",
      key: "t/default/public-uploads/o1/a.png",
      alt: "A",
    };

    expect(field.schema.safeParse(image).success).toBeTruthy();
    expect(field.schema.safeParse(null).success).toBeTruthy();
    expect(field.schema.safeParse({ alt: "A" }).success).toBeFalsy();
    expect(
      media({ label: "Cover", required: true }).schema.safeParse(null).success
    ).toBeFalsy();
  });

  it("seo holds an optional meta title, description and Open Graph image", () => {
    const field = seo();

    expect(field.schema.safeParse({}).success).toBeTruthy();
    // oxlint-disable-next-line unicorn/no-useless-undefined -- the missing value is the case under test
    expect(field.schema.safeParse(undefined).success).toBeTruthy();
    expect(
      field.schema.safeParse({ metaTitle: "x".repeat(71) }).success
    ).toBeFalsy();
    expect(
      field.schema.safeParse({ metaDescription: "x".repeat(161) }).success
    ).toBeFalsy();
  });
});

describe(defineCollection, () => {
  it("builds a data schema from every field except title and slug", () => {
    const collection = pages();

    expect(Object.keys(collection.dataSchema.shape)).toStrictEqual(["body"]);
    expect(collection.dataSchema.safeParse({ body: DOC }).success).toBeTruthy();
  });

  it("refuses unknown keys in data", () => {
    const result = pages().dataSchema.safeParse({ body: DOC, extra: 1 });

    expect(result.success).toBeFalsy();
  });

  it("requires a text title field and a slug field", () => {
    expect(() =>
      defineCollection({
        name: "x",
        label: "X",
        singular: "X",
        fields: { slug: slug(), body: richText({ label: "Body" }) },
      } as never)
    ).toThrow(/title/);
    expect(() =>
      defineCollection({
        name: "x",
        label: "X",
        singular: "X",
        fields: { title: text({ label: "Title" }) },
      } as never)
    ).toThrow(/slug/);
  });

  it("refuses a name that is not lower-case kebab", () => {
    expect(() =>
      defineCollection({
        name: "Blog Posts",
        label: "X",
        singular: "X",
        fields: { title: text({ label: "Title" }), slug: slug() },
      })
    ).toThrow(/name/);
  });
});

describe(defineCms, () => {
  it("looks a collection up by name", () => {
    const cms = defineCms({ collections: [pages(), blogCollection()] });

    expect(cms.collection("pages").name).toBe("pages");
    expect(cms.has("blog")).toBeTruthy();
    expect(cms.has("nope")).toBeFalsy();
    expect(cms.collections.map((collection) => collection.name)).toStrictEqual([
      "pages",
      "blog",
    ]);
  });

  it("throws on an unknown collection", () => {
    const cms = defineCms({ collections: [pages()] });

    expect(() => cms.collection("nope" as never)).toThrow(/not registered/);
  });

  it("throws on a collection registered twice", () => {
    expect(() => defineCms({ collections: [pages(), pages()] })).toThrow(
      /registered twice/
    );
  });

  it("accepts an empty registry", () => {
    expect(defineCms({ collections: [] }).collections).toStrictEqual([]);
  });
});

describe("blog collection", () => {
  const blog = blogCollection();

  it("declares title, slug, body, cover, excerpt and seo", () => {
    expect(Object.keys(blog.fields)).toStrictEqual([
      "title",
      "slug",
      "body",
      "cover",
      "excerpt",
      "seo",
    ]);
  });

  it("accepts a post with only a body", () => {
    expect(blog.dataSchema.safeParse({ body: DOC }).success).toBeTruthy();
  });

  it("refuses a post with no body", () => {
    expect(blog.dataSchema.safeParse({}).success).toBeFalsy();
  });
});
