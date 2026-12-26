import { describe, expect, it } from "vitest";
import {
  assertDeletable,
  canonicalJson,
  CmsRepositoryError,
  hasUnpublishedEdits,
  pageWindow,
  publishedAtFor,
  REVISION_LIMIT,
  redirectSlugFor,
  revisionsToPrune,
} from "./cms-rules";

function revisions(count: number) {
  // Newest first is not assumed: the input is shuffled by id order, oldest id first.
  return Array.from({ length: count }, (_, i) => ({
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)),
    id: `r${String(i).padStart(3, "0")}`,
  }));
}

describe(revisionsToPrune, () => {
  it("keeps the newest 50 and prunes the rest", () => {
    expect(REVISION_LIMIT).toBe(50);

    const pruned = revisionsToPrune(revisions(53), null);

    expect(pruned).toStrictEqual(["r000", "r001", "r002"]);
  });

  it("prunes nothing at or under the limit", () => {
    expect(revisionsToPrune(revisions(50), null)).toStrictEqual([]);
  });

  it("never prunes the live revision, however old", () => {
    const pruned = revisionsToPrune(revisions(53), "r001");

    expect(pruned).toStrictEqual(["r000", "r002"]);
  });

  it("orders by createdAt, not by input order", () => {
    const shuffled = revisions(52).toReversed();

    expect(revisionsToPrune(shuffled, null)).toStrictEqual(["r000", "r001"]);
  });
});

describe(canonicalJson, () => {
  it("ignores key order, which Postgres jsonb does not keep", () => {
    expect(
      canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } })
    ).toBe(canonicalJson({ a: { c: null, d: [1, { x: 1, y: 2 }] }, b: 1 }));
  });

  it("tells different values apart", () => {
    expect(canonicalJson({ a: [1, 2] })).not.toBe(canonicalJson({ a: [2, 1] }));
  });
});

describe(hasUnpublishedEdits, () => {
  const live = { data: { body: { type: "doc" } }, slug: "a", title: "A" };

  it("is false for a published entry equal to its live revision", () => {
    expect(
      hasUnpublishedEdits({ status: "published", ...live }, live)
    ).toBeFalsy();
  });

  it("is true when the title, the slug or the data differ", () => {
    for (const change of [
      { title: "B" },
      { slug: "b" },
      { data: { body: { type: "doc", content: [] } } },
    ]) {
      expect(
        hasUnpublishedEdits({ status: "published", ...live, ...change }, live),
        JSON.stringify(change)
      ).toBeTruthy();
    }
  });

  it("is false for a draft or an archived entry", () => {
    expect(
      hasUnpublishedEdits({ status: "draft", ...live, title: "B" }, null)
    ).toBeFalsy();
    expect(
      hasUnpublishedEdits({ status: "archived", ...live, title: "B" }, null)
    ).toBeFalsy();
  });
});

describe(publishedAtFor, () => {
  it("sets the date on the first publish only", () => {
    const now = new Date("2026-11-07T10:00:00Z");
    const first = new Date("2026-10-01T10:00:00Z");

    expect(publishedAtFor(null, now)).toBe(now);
    expect(publishedAtFor(first, now)).toBe(first);
  });
});

describe(redirectSlugFor, () => {
  it("returns the old live slug when publish changes it", () => {
    expect(redirectSlugFor("old", "new")).toBe("old");
  });

  it("returns null on a first publish or an unchanged slug", () => {
    expect(redirectSlugFor(null, "new")).toBeNull();
    expect(redirectSlugFor("same", "same")).toBeNull();
  });
});

describe(assertDeletable, () => {
  it("allows draft and archived entries", () => {
    assertDeletable("draft");
    assertDeletable("archived");
  });

  it("refuses a published entry with invalid_state", () => {
    expect(() => assertDeletable("published")).toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof CmsRepositoryError && error.code === "invalid_state"
      )
    );
  });
});

describe(pageWindow, () => {
  it("turns a 1-based page into a limit and offset", () => {
    expect(pageWindow(3, 10)).toStrictEqual({ limit: 10, offset: 20, page: 3 });
  });

  it("clamps a page below 1 and a non-integer page", () => {
    expect(pageWindow(0, 10)).toStrictEqual({ limit: 10, offset: 0, page: 1 });
    expect(pageWindow(Number.NaN, 10)).toStrictEqual({
      limit: 10,
      offset: 0,
      page: 1,
    });
    expect(pageWindow(2.7, 10)).toStrictEqual({
      limit: 10,
      offset: 10,
      page: 2,
    });
  });
});
