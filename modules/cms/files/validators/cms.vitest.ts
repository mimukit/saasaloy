// Tests for the cms request bodies and queries.

import { describe, expect, it } from "vitest";
import {
  cmsCollectionParam,
  cmsDraftInput,
  cmsEntryInput,
  cmsListQuery,
  cmsPublicListQuery,
  cmsVersionInput,
} from "./cms";

const DOC = { body: { type: "doc" } };

describe("the cmsEntryInput schema", () => {
  it("accepts a title, a slug and a data object", () => {
    expect(
      cmsEntryInput.safeParse({ title: "Hello", slug: "hello", data: DOC })
        .success
    ).toBeTruthy();
  });

  it("refuses a blank title, a bad slug and a non-object data", () => {
    for (const body of [
      { title: " ", slug: "hello", data: DOC },
      { title: "Hello", slug: "Hello World", data: DOC },
      { title: "Hello", slug: "hello", data: [] },
      { title: "Hello", slug: "hello", data: "x" },
    ]) {
      expect(
        cmsEntryInput.safeParse(body).success,
        JSON.stringify(body)
      ).toBeFalsy();
    }
  });
});

describe("the first issue, which the api reports", () => {
  it("names the empty title of a new, empty entry, not the slug that follows it", () => {
    const empty = { data: DOC, slug: "", title: "", version: 1 };
    for (const schema of [cmsEntryInput, cmsDraftInput]) {
      const [issue] = schema.safeParse(empty).error?.issues ?? [];

      expect(issue?.path).toStrictEqual(["title"]);
      expect(issue?.message).toBe("Enter a title.");
    }
  });
});

describe("the cmsDraftInput schema", () => {
  it("needs the version the edit started from", () => {
    const body = { title: "Hello", slug: "hello", data: DOC };

    expect(cmsDraftInput.safeParse(body).success).toBeFalsy();
    expect(
      cmsDraftInput.safeParse({ ...body, version: 3 }).success
    ).toBeTruthy();
    expect(
      cmsDraftInput.safeParse({ ...body, version: 0 }).success
    ).toBeFalsy();
  });
});

describe("the cmsVersionInput schema", () => {
  it("accepts a positive whole version", () => {
    expect(cmsVersionInput.safeParse({ version: 1 }).success).toBeTruthy();
    expect(cmsVersionInput.safeParse({ version: 1.5 }).success).toBeFalsy();
  });
});

describe("the cmsListQuery schema", () => {
  it("defaults to page 1 and the current filter", () => {
    expect(cmsListQuery.parse({})).toStrictEqual({
      page: 1,
      status: "current",
    });
  });

  it("reads the page from a query string and checks the filter", () => {
    expect(cmsListQuery.parse({ page: "2", status: "archived" })).toStrictEqual(
      {
        page: 2,
        status: "archived",
      }
    );
    expect(cmsListQuery.safeParse({ status: "deleted" }).success).toBeFalsy();
    expect(cmsListQuery.safeParse({ page: "0" }).success).toBeFalsy();
  });
});

describe("the cmsPublicListQuery schema", () => {
  it("defaults to page 1", () => {
    expect(cmsPublicListQuery.parse({})).toStrictEqual({ page: 1 });
  });
});

describe("the cmsCollectionParam schema", () => {
  it("accepts a lower-case kebab name", () => {
    expect(
      cmsCollectionParam.safeParse({ collection: "blog" }).success
    ).toBeTruthy();
    expect(
      cmsCollectionParam.safeParse({ collection: "Blog" }).success
    ).toBeFalsy();
  });
});
