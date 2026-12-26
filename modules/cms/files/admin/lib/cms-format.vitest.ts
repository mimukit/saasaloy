// Tests for ./cms-format.ts. Every date is formatted in UTC here, so the result does not
// depend on the machine.

import { describe, expect, it } from "vitest";
import {
  chipCounts,
  conflictText,
  readConflict,
  relativeTime,
  revisionNumbers,
  savedLine,
  shortDate,
} from "./cms-format";

const NOW = new Date("2026-11-07T10:00:00.000Z");
const UTC = { timeZone: "UTC" };
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

describe(relativeTime, () => {
  it("says just now under a minute", () => {
    expect(relativeTime(ago(0.4), NOW, UTC)).toBe("just now");
  });

  it("counts minutes under an hour", () => {
    expect(relativeTime(ago(38), NOW, UTC)).toBe("38 min ago");
    expect(relativeTime(ago(1), NOW, UTC)).toBe("1 min ago");
  });

  it("counts hours under 36 hours, with one hour singular", () => {
    expect(relativeTime(ago(60), NOW, UTC)).toBe("1 hour ago");
    expect(relativeTime(ago(95), NOW, UTC)).toBe("2 hours ago");
    expect(relativeTime(ago(60 * 26), NOW, UTC)).toBe("26 hours ago");
    expect(relativeTime(ago(60 * 36 - 1), NOW, UTC)).toBe("36 hours ago");
  });

  it("shows the date and time from 36 hours on", () => {
    expect(relativeTime(ago(60 * 36), NOW, UTC)).toBe("5 Nov 2026, 22:00");
    expect(relativeTime(ago(60 * 24 * 3), NOW, UTC)).toBe("4 Nov 2026, 10:00");
  });

  it("takes an ISO string as well as a Date", () => {
    expect(relativeTime("2026-11-07T09:22:00.000Z", NOW, UTC)).toBe(
      "38 min ago"
    );
  });

  it("treats a time a little in the future as just now", () => {
    expect(relativeTime(ago(-2), NOW, UTC)).toBe("just now");
  });
});

describe(shortDate, () => {
  it("writes day, short month and year", () => {
    expect(shortDate("2026-10-12T08:00:00.000Z", UTC)).toBe("12 Oct 2026");
  });
});

describe(chipCounts, () => {
  it("adds draft and published into current, and everything into all", () => {
    expect(chipCounts({ archived: 1, draft: 2, published: 3 })).toStrictEqual({
      all: 6,
      archived: 1,
      current: 5,
      draft: 2,
      published: 3,
    });
  });
});

describe(revisionNumbers, () => {
  it("numbers a newest-first list from the oldest, which is 1", () => {
    expect(revisionNumbers(5)).toStrictEqual([5, 4, 3, 2, 1]);
    expect(revisionNumbers(0)).toStrictEqual([]);
  });
});

describe(savedLine, () => {
  it("names the unpublished edits on a published entry", () => {
    expect(
      savedLine(
        { hasUnpublishedEdits: true, status: "published", updatedAt: ago(38) },
        NOW,
        UTC
      )
    ).toBe("Draft saved 38 min ago. Unpublished edits.");
  });

  it("says the live post matches when nothing is pending", () => {
    expect(
      savedLine(
        { hasUnpublishedEdits: false, status: "published", updatedAt: ago(95) },
        NOW,
        UTC
      )
    ).toBe("Saved 2 hours ago. The live post matches the draft.");
  });

  it("says a draft is not live", () => {
    expect(
      savedLine(
        { hasUnpublishedEdits: false, status: "draft", updatedAt: ago(5) },
        NOW,
        UTC
      )
    ).toBe("Draft saved 5 min ago. Not live.");
  });

  it("says an archived entry is offline", () => {
    expect(
      savedLine(
        { hasUnpublishedEdits: false, status: "archived", updatedAt: ago(5) },
        NOW,
        UTC
      )
    ).toBe("Archived. Saved 5 min ago.");
  });
});

describe(readConflict, () => {
  it("reads the 409 body the api sends", () => {
    expect(
      readConflict({
        conflict: {
          updatedAt: "2026-11-07T09:58:00.000Z",
          updatedByName: "Tanvir Hasan",
          version: 4,
        },
        error: { code: "conflict", message: "Reload." },
      })
    ).toStrictEqual({
      updatedAt: "2026-11-07T09:58:00.000Z",
      updatedByName: "Tanvir Hasan",
      version: 4,
    });
  });

  it("keeps a null editor name", () => {
    expect(
      readConflict({
        conflict: { updatedAt: "x", updatedByName: null, version: 2 },
        error: { code: "conflict" },
      })?.updatedByName
    ).toBeNull();
  });

  it("answers null for every other body", () => {
    expect(readConflict({ error: { code: "slug_taken" } })).toBeNull();
    expect(readConflict(null)).toBeNull();
    expect(readConflict("conflict")).toBeNull();
  });
});

describe(conflictText, () => {
  const conflict = {
    updatedAt: "2026-11-07T09:58:00.000Z",
    updatedByName: "Tanvir Hasan",
    version: 4,
  };

  it("names the other editor and the time, as the mockup reads", () => {
    expect(
      conflictText({
        action: "save",
        conflict,
        now: NOW,
        singular: "Post",
        ...UTC,
      })
    ).toStrictEqual({
      description:
        "Tanvir Hasan saved a newer version at 09:58, so your save was not applied. Reload to load the newer version. Your edits in this form are lost on reload, so copy any text you want to keep first.",
      title: "This post changed in another tab",
    });
  });

  it("names the action that was refused", () => {
    expect(
      conflictText({
        action: "publish",
        conflict,
        now: NOW,
        singular: "Post",
        ...UTC,
      }).description
    ).toMatch(/so your publish was not applied/);
  });

  it("writes the date as well when the other save was not today", () => {
    expect(
      conflictText({
        action: "save",
        conflict: { ...conflict, updatedAt: "2026-11-05T09:58:00.000Z" },
        now: NOW,
        singular: "Post",
        ...UTC,
      }).description
    ).toMatch(/saved a newer version on 5 Nov 2026 at 09:58/);
  });

  it("says someone when the other editor's account is gone", () => {
    expect(
      conflictText({
        action: "save",
        conflict: { ...conflict, updatedByName: null },
        now: NOW,
        singular: "Page",
        ...UTC,
      }).description
    ).toMatch(/^Someone saved a newer version/);
  });
});
