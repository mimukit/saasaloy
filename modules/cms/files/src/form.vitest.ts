// Tests for ./form.ts, the rules that turn a collection definition into the editor form.
// The collections are built with the real builders.

import { describe, expect, it } from "vitest";
import { blogCollection } from "./collections/blog";
import { defineCollection } from "./define";
import { media, richText, slug, text } from "./fields";
import {
  emptyValues,
  formLayout,
  isDirty,
  nextSlug,
  seoPlaceholders,
  slugPrefix,
  toPayload,
  valuesFromEntry,
} from "./form";

const blog = blogCollection();

function products() {
  return defineCollection({
    fields: {
      title: text({ label: "Name", required: true }),
      slug: slug(),
      summary: text({ label: "Summary", multiline: true, placement: "side" }),
      description: richText({ label: "Description" }),
      photo: media({ label: "Photo", placement: "main" }),
    },
    label: "Products",
    name: "products",
    singular: "Product",
  });
}

describe(formLayout, () => {
  it("puts the blog's title, slug and body in the main column", () => {
    const { main } = formLayout(blog);

    expect(main.map((entry) => entry.key)).toStrictEqual([
      "title",
      "slug",
      "body",
    ]);
  });

  it("puts the blog's cover, excerpt and SEO in the side column, in order", () => {
    const { side } = formLayout(blog);

    expect(side.map((entry) => entry.key)).toStrictEqual([
      "cover",
      "excerpt",
      "seo",
    ]);
  });

  it("follows a field's placement over its kind's default", () => {
    const layout = formLayout(products());

    expect(layout.main.map((entry) => entry.key)).toStrictEqual([
      "title",
      "slug",
      "description",
      "photo",
    ]);
    expect(layout.side.map((entry) => entry.key)).toStrictEqual(["summary"]);
  });
});

describe(emptyValues, () => {
  it("gives each field kind its empty value", () => {
    expect(emptyValues(blog)).toStrictEqual({
      data: {
        body: { content: [{ type: "paragraph" }], type: "doc" },
        cover: null,
        excerpt: "",
        seo: {},
      },
      slug: "",
      title: "",
    });
  });

  it("passes the collection's data schema once a title is set", () => {
    const values = emptyValues(blog);
    const payload = toPayload(blog, { ...values, slug: "hi", title: "Hi" });

    expect(blog.dataSchema.safeParse(payload.data).success).toBeTruthy();
  });
});

describe(valuesFromEntry, () => {
  it("fills gaps in stored data with the empty values", () => {
    const values = valuesFromEntry(blog, {
      data: { body: { content: [], type: "doc" } },
      slug: "a",
      title: "A",
    });

    expect(values.data.excerpt).toBe("");
    expect(values.data.cover).toBeNull();
    expect(values.data.seo).toStrictEqual({});
    expect(values.data.body).toStrictEqual({ content: [], type: "doc" });
  });

  it("drops a key the collection no longer declares", () => {
    const values = valuesFromEntry(blog, {
      data: { gone: 1 },
      slug: "a",
      title: "A",
    });

    expect("gone" in values.data).toBeFalsy();
  });
});

describe(toPayload, () => {
  it("trims the title and leaves out an empty optional text", () => {
    const values = emptyValues(blog);
    const payload = toPayload(blog, {
      ...values,
      data: { ...values.data, excerpt: "   " },
      slug: "hi",
      title: "  Hi  ",
    });

    expect(payload.title).toBe("Hi");
    expect("excerpt" in payload.data).toBeFalsy();
  });

  it("leaves out empty SEO strings but keeps the ones set", () => {
    const values = emptyValues(blog);
    const payload = toPayload(blog, {
      ...values,
      data: {
        ...values.data,
        seo: { metaDescription: "", metaTitle: " Short " },
      },
      slug: "hi",
      title: "Hi",
    });

    expect(payload.data.seo).toStrictEqual({ metaTitle: "Short" });
  });

  it("keeps a removed image as null", () => {
    const payload = toPayload(blog, {
      ...emptyValues(blog),
      slug: "a",
      title: "A",
    });

    expect(payload.data.cover).toBeNull();
  });
});

describe(isDirty, () => {
  it("ignores key order and whitespace a save would trim", () => {
    const values = { ...emptyValues(blog), slug: "a", title: "A" };
    const same = {
      ...values,
      data: { seo: {}, excerpt: "", cover: null, body: values.data.body },
      title: "A ",
    };

    expect(isDirty(blog, values, same)).toBeFalsy();
  });

  it("sees a changed field", () => {
    const values = { ...emptyValues(blog), slug: "a", title: "A" };

    expect(
      isDirty(blog, values, {
        ...values,
        data: { ...values.data, excerpt: "New" },
      })
    ).toBeTruthy();
  });
});

describe(nextSlug, () => {
  it("follows the title while the slug is empty", () => {
    expect(
      nextSlug({ previousTitle: "", slug: "", title: "Hello there" })
    ).toBe("hello-there");
  });

  it("follows the title while the slug still matches the old title", () => {
    expect(
      nextSlug({ previousTitle: "Hello", slug: "hello", title: "Hello world" })
    ).toBe("hello-world");
  });

  it("keeps a slug the admin typed", () => {
    expect(
      nextSlug({
        previousTitle: "Hello",
        slug: "custom",
        title: "Hello world",
      })
    ).toBe("custom");
  });
});

describe(slugPrefix, () => {
  it("uses the configured base path for the blog", () => {
    expect(slugPrefix("blog", "/blog")).toBe("/blog/");
    expect(slugPrefix("blog", "/news/")).toBe("/news/");
  });

  it("uses the collection name for any other collection", () => {
    expect(slugPrefix("products", "/blog")).toBe("/products/");
  });
});

describe(seoPlaceholders, () => {
  it("shows the title and the excerpt as the fallbacks", () => {
    const values = emptyValues(blog);

    expect(
      seoPlaceholders({
        ...values,
        data: { ...values.data, excerpt: "A short summary." },
        title: "Hello",
      })
    ).toStrictEqual({
      metaDescription: "A short summary.",
      metaTitle: "Hello",
    });
  });

  it("says what fills an empty description when there is no excerpt", () => {
    expect(seoPlaceholders({ ...emptyValues(blog), title: "" })).toStrictEqual({
      metaDescription: "Uses the excerpt when empty.",
      metaTitle: "Uses the title when empty.",
    });
  });
});
