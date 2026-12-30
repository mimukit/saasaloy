import { setTimeout } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { createSessionCache } from "./session-cache";
import type { SessionAnswer } from "./session-cache";

interface Session {
  id: string;
}

/** One request: what the api does with it, and how long that takes. */
interface Turn {
  answer: SessionAnswer<Session> | Error;
  after?: number;
}

const ana: SessionAnswer<Session> = { data: { id: "ana" } };
const nobody: SessionAnswer<Session> = { data: null };
const refused = { data: null, error: { status: 503 } };
const offline = new Error("offline");

/** A cache over the scripted requests, and who its listener heard of. */
function setUp(...turns: Turn[]) {
  const heard: (string | null)[] = [];
  let asked = 0;
  const cache = createSessionCache<Session>(
    async () => {
      const turn = turns[asked];
      asked += 1;
      await setTimeout(turn?.after ?? 0);
      if (turn === undefined || turn.answer instanceof Error) {
        throw turn?.answer ?? new Error("one request too many");
      }
      return turn.answer;
    },
    (session) => heard.push(session?.id ?? null)
  );
  return { asked: () => asked, cache, heard };
}

describe(createSessionCache, () => {
  it("asks once, and reports the answer once", async () => {
    const { asked, cache, heard } = setUp({ answer: ana });

    await expect(
      Promise.all([cache.load(), cache.load()])
    ).resolves.toStrictEqual([{ id: "ana" }, { id: "ana" }]);
    expect(asked()).toBe(1);
    expect(heard).toStrictEqual(["ana"]);
  });

  it("reports nothing for a request that failed, and asks again", async () => {
    const { cache, heard } = setUp(
      { answer: refused },
      { answer: offline },
      { answer: ana }
    );

    await expect(cache.load()).resolves.toBeNull();
    await expect(cache.load()).resolves.toBeNull();
    expect(heard).toStrictEqual([]);

    await cache.load();

    expect(heard).toStrictEqual(["ana"]);
  });

  it("reports a sign-out at once, whatever the next request does", async () => {
    const { cache, heard } = setUp({ answer: ana }, { answer: offline });
    await cache.load();
    cache.end();

    expect(heard).toStrictEqual(["ana", null]);

    await cache.load();

    expect(heard).toStrictEqual(["ana", null]);
  });

  it("ignores an answer that arrives after a newer request", async () => {
    const { asked, cache, heard } = setUp(
      { after: 20, answer: ana },
      { answer: nobody }
    );
    const late = cache.load();
    cache.end();
    await cache.load();
    await late;

    expect(heard).toStrictEqual([null, null]);

    // The late answer did not clear the newer one either.
    await cache.load();

    expect(asked()).toBe(2);
  });
});
