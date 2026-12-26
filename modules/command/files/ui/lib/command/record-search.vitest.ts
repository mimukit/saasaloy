// Tests for ./record-search.ts. This file is NOT in the descriptor's `files` list, so
// `add command` never copies it into a user's project; it exists for this repo only.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RecordSearchSource } from "@repo/ui/lib/shell/record-search";
import {
  parseResults,
  RECORD_SEARCH_DELAY_MS,
  recordQuery,
  scheduleRecordSearch,
  searchRecords,
  sourceUrl,
} from "./record-search.ts";
import type { RecordSearchOutcome, Timer } from "./record-search.ts";

const USERS: RecordSearchSource = {
  id: "users",
  label: "Users",
  path: "/admin/users/search",
};
const ORDERS: RecordSearchSource = {
  id: "orders",
  label: "Orders",
  path: "/admin/shop/orders/search",
};

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function ignore(): void {
  // A test that reads no outcome.
}

const NADIA = {
  id: "u1",
  title: "Nadia Rahman",
  subtitle: "nadia@example.com",
  to: "/users?user=u1",
};

/** A request that answers each path from a map, and records what it was asked. */
function fakeRequest(answers: Record<string, () => Promise<Response>>) {
  const asked: string[] = [];
  const request = (path: string): Promise<Response> => {
    asked.push(path);
    const base = path.slice(0, path.indexOf("?"));
    const answer = answers[base];
    return answer === undefined
      ? Promise.reject(new Error("no route"))
      : answer();
  };
  return { asked, request };
}

/** A timer a test moves by hand. */
function manualTimers() {
  let next = 0;
  const pending = new Map<number, { run: () => void; at: number }>();
  let now = 0;
  const timer: Timer = (run, ms) => {
    next += 1;
    const id = next;
    pending.set(id, { run, at: now + ms });
    return () => {
      pending.delete(id);
    };
  };
  const advance = (ms: number) => {
    now += ms;
    for (const [id, entry] of pending) {
      if (entry.at <= now) {
        pending.delete(id);
        entry.run();
      }
    }
  };
  return { timer, advance, pending };
}

const settle = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

describe("recordQuery", () => {
  it("sends nothing under two characters, after trimming", () => {
    assert.equal(recordQuery(""), null);
    assert.equal(recordQuery("n"), null);
    assert.equal(recordQuery("  n  "), null);
    assert.equal(recordQuery(" na "), "na");
  });

  it("sends nothing over 100 characters, which every endpoint refuses", () => {
    assert.equal(recordQuery("a".repeat(100)), "a".repeat(100));
    assert.equal(recordQuery("a".repeat(101)), null);
  });
});

describe("sourceUrl", () => {
  it("asks for the query and a limit of 5, encoded", () => {
    assert.equal(
      sourceUrl("/admin/users/search", "50% off & more"),
      "/admin/users/search?q=50%25+off+%26+more&limit=5"
    );
  });

  it("joins with & when the path already holds a search string", () => {
    assert.equal(sourceUrl("/s?kind=a", "ab", 3), "/s?kind=a&q=ab&limit=3");
  });
});

describe("parseResults", () => {
  it("reads id, title, subtitle and to, and caps the list at the limit", () => {
    const rows = Array.from({ length: 7 }, (_, index) => ({
      id: String(index),
      title: `Row ${String(index)}`,
      to: `/x/${String(index)}`,
    }));
    assert.deepEqual(parseResults({ results: [NADIA] }), [NADIA]);
    assert.equal(parseResults({ results: rows }).length, 5);
  });

  it("drops an empty or null subtitle", () => {
    assert.deepEqual(
      parseResults({
        results: [{ id: "a", title: "A", subtitle: null, to: "/a" }],
      }),
      [{ id: "a", title: "A", to: "/a" }]
    );
  });

  it("throws on a body of the wrong shape or a `to` outside the app", () => {
    for (const body of [
      null,
      { results: "no" },
      { results: [{ id: 1, title: "A", to: "/a" }] },
      { results: [{ id: "a", title: "A", to: "https://evil.test" }] },
      { results: [{ id: "a", title: "A", to: "//evil.test" }] },
      { results: [{ id: "a", title: "A", subtitle: 3, to: "/a" }] },
    ]) {
      assert.throws(() => parseResults(body), TypeError);
    }
  });
});

describe("searchRecords", () => {
  const signal = new AbortController().signal;

  it("asks every source and keeps the sources' order", async () => {
    const order = { id: "o1", title: "Order #1042", to: "/shop/orders/o1" };
    const { asked, request } = fakeRequest({
      [USERS.path]: () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve(json({ results: [NADIA] }));
          }, 5);
        }),
      [ORDERS.path]: () => Promise.resolve(json({ results: [order] })),
    });
    const outcome = await searchRecords([USERS, ORDERS], "na", request, signal);
    assert.deepEqual(asked, [
      "/admin/users/search?q=na&limit=5",
      "/admin/shop/orders/search?q=na&limit=5",
    ]);
    assert.deepEqual(
      outcome.groups.map((group) => group.source.id),
      ["users", "orders"]
    );
    assert.equal(outcome.noMatch, false);
  });

  it("drops only the group of a source that answers 500, a network error or bad JSON", async () => {
    for (const broken of [
      () => Promise.resolve(json({ error: "boom" }, 500)),
      () => Promise.reject(new TypeError("Failed to fetch")),
      () => Promise.resolve(new Response("<html>", { status: 200 })),
    ]) {
      const { request } = fakeRequest({
        [USERS.path]: () => Promise.resolve(json({ results: [NADIA] })),
        [ORDERS.path]: broken,
      });
      const outcome = await searchRecords(
        [USERS, ORDERS],
        "na",
        request,
        signal
      );
      assert.deepEqual(outcome.groups, [{ source: USERS, results: [NADIA] }]);
      assert.equal(outcome.noMatch, false);
    }
  });

  it("reports no match only when every source answered with no result", async () => {
    const empty = () => Promise.resolve(json({ results: [] }));
    const all = fakeRequest({ [USERS.path]: empty, [ORDERS.path]: empty });
    const oneFailed = fakeRequest({
      [USERS.path]: empty,
      [ORDERS.path]: () => Promise.resolve(json({}, 500)),
    });
    const none = await searchRecords(
      [USERS, ORDERS],
      "zz",
      all.request,
      signal
    );
    const partial = await searchRecords(
      [USERS, ORDERS],
      "zz",
      oneFailed.request,
      signal
    );
    assert.deepEqual(none, { query: "zz", groups: [], noMatch: true });
    assert.equal(partial.noMatch, false);
  });
});

describe("scheduleRecordSearch", () => {
  it("asks once, 200 ms after the last key", async () => {
    const { timer, advance } = manualTimers();
    const { asked, request } = fakeRequest({
      [USERS.path]: () => Promise.resolve(json({ results: [NADIA] })),
    });
    const outcomes: RecordSearchOutcome[] = [];
    const onOutcome = (outcome: RecordSearchOutcome) => {
      outcomes.push(outcome);
    };

    const cancelFirst = scheduleRecordSearch({
      text: "na",
      sources: [USERS],
      request,
      onOutcome,
      timer,
    });
    advance(RECORD_SEARCH_DELAY_MS - 1);
    cancelFirst();
    scheduleRecordSearch({
      text: "nad",
      sources: [USERS],
      request,
      onOutcome,
      timer,
    });
    advance(RECORD_SEARCH_DELAY_MS - 1);
    assert.deepEqual(asked, []);
    advance(1);
    await settle();

    assert.deepEqual(asked, ["/admin/users/search?q=nad&limit=5"]);
    assert.equal(outcomes.length, 1);
    assert.equal(outcomes[0]?.query, "nad");
  });

  it("schedules nothing under two characters or with no source", () => {
    const { timer, pending } = manualTimers();
    const { request } = fakeRequest({});
    scheduleRecordSearch({
      text: "n",
      sources: [USERS],
      request,
      onOutcome: ignore,
      timer,
    });
    scheduleRecordSearch({
      text: "nadia",
      sources: [],
      request,
      onOutcome: ignore,
      timer,
    });
    assert.equal(pending.size, 0);
  });

  it("drops the outcome of a search cancelled while its requests were in flight", async () => {
    const { timer, advance } = manualTimers();
    let release: () => void = ignore;
    const request = (_path: string, signal: AbortSignal) =>
      new Promise<Response>((resolve) => {
        release = () => {
          resolve(json({ results: [NADIA] }));
        };
        assert.equal(signal.aborted, false);
      });
    const outcomes: RecordSearchOutcome[] = [];
    const cancel = scheduleRecordSearch({
      text: "nadia",
      sources: [USERS],
      request,
      onOutcome: (outcome) => {
        outcomes.push(outcome);
      },
      timer,
    });
    advance(RECORD_SEARCH_DELAY_MS);
    cancel();
    release();
    await settle();
    assert.deepEqual(outcomes, []);
  });
});
