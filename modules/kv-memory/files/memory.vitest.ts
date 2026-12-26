// Tests for the in-process provider: TTL expiry, the `list` cursor over 2,500 keys, and
// the fixed-window counter behind `consume`.
//
// Nothing here is stubbed.

import { afterEach, describe, expect, it, vi } from "vitest";
import { memory } from "./memory";
import { defineKv, definePolicy } from "../index";
import { KvError } from "../provider";
import type { KvClient } from "../index";

const ENV = { KV_PROVIDER: "memory" };

const STRICT = definePolicy({ limit: 3, name: "strict", periodSeconds: 60 });

const provider = memory();

/** A client over the one shared provider instance, so `reset()` clears what a test wrote. */
function client(): KvClient {
  return defineKv({ policies: [STRICT], providers: [provider] }).create(ENV);
}

// Mid-window for every period: on the real clock a run that crosses a period boundary
// restarts the count and the refusal never comes.
const MID_WINDOW = Date.UTC(2026, 0, 1, 0, 0, 30);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

afterEach(() => {
  provider.reset();
  vi.useRealTimers();
});

describe("memory kv provider", () => {
  it("selects on KV_PROVIDER and round-trips a value through the core", async () => {
    const store = client();

    expect(store.provider).toBe("memory");

    const key = store.key({ namespace: "widget", parts: ["w_1"] });

    expect(key).toBe("widget:w_1");

    await expect(store.get(key)).resolves.toBeNull();

    await store.set(key, { count: 2, name: "hello" });

    await expect(store.get(key)).resolves.toStrictEqual({
      count: 2,
      name: "hello",
    });

    await store.delete(key);

    await expect(store.get(key)).resolves.toBeNull();
  });

  it("drops an expired entry instead of keeping it in memory", async () => {
    const store = client();
    const key = "ttl:short";

    await store.set(key, "here", { ttlSeconds: 1 });

    await expect(store.get(key)).resolves.toBe("here");

    await sleep(1100);

    await expect(store.get(key)).resolves.toBeNull();
    // The expired entry is dropped on the way past, not left to leak.
    expect(provider.size()).toBe(0);
  });

  it("pages 2,500 keys with the cursor it issued", async () => {
    const store = client();
    const total = 2500;

    for (let index = 0; index < total; index += 1) {
      // Zero-padded, so lexicographic order is numeric order and a missed key shows up
      // as a gap rather than as a reshuffle.
      await store.set(`page:${String(index).padStart(4, "0")}`, index);
    }

    const seen = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    let complete = false;

    do {
      const result = await store.list({
        prefix: "page:",
        ...(cursor === undefined ? {} : { cursor }),
      });
      pages += 1;
      for (const key of result.keys) {
        expect(seen.has(key), `duplicate key ${key}`).toBeFalsy();

        seen.add(key);
      }
      complete = result.complete;
      cursor = result.cursor;

      expect(complete).toBe(cursor === undefined);
      expect(pages, "the cursor is not advancing").toBeLessThanOrEqual(10);
    } while (!complete);

    expect(seen.size).toBe(total);
    // 1,000 per page, KV's own default: three pages for 2,500 keys.
    expect(pages).toBe(3);
    expect(seen.has("page:0000")).toBeTruthy();
    expect(seen.has("page:2499")).toBeTruthy();
  });

  it("honours prefix and limit, and skips expired keys", async () => {
    const store = client();
    await store.set("a:1", 1);
    await store.set("a:2", 2);
    await store.set("b:1", 3);
    await store.set("a:3", 4, { ttlSeconds: 1 });

    const first = await store.list({ limit: 2, prefix: "a:" });

    expect(first.keys).toStrictEqual(["a:1", "a:2"]);
    expect(first.complete).toBeFalsy();

    const second = await store.list({
      limit: 2,
      prefix: "a:",
      // Non-null: the page above was incomplete.
      cursor: first.cursor as string,
    });

    expect(second.keys).toStrictEqual(["a:3"]);
    expect(second.complete).toBeTruthy();

    await sleep(1100);
    const third = await store.list({ prefix: "a:" });

    expect(third.keys).toStrictEqual(["a:1", "a:2"]);
  });

  it("refuses a cursor it did not issue", async () => {
    const store = client();

    await expect(() =>
      store.list({ cursor: "not base64 ***" })
    ).rejects.toThrow(
      expect.toSatisfy((error: unknown) => {
        expect.assert(error instanceof KvError);
        expect(error.code).toBe("not_supported");

        return true;
      })
    );
  });

  it("counts a fixed window in consume, and reports remaining and resetAt", async () => {
    vi.useFakeTimers({ now: MID_WINDOW, toFake: ["Date"] });
    const store = client();
    const before = Date.now();

    const first = await store.consume({ key: "1.2.3.4", policy: "strict" });

    expect(first.success).toBeTruthy();
    expect(first.remaining).toBe(2);
    expect(first.resetAt ?? 0).toBeGreaterThan(before);

    await expect(
      store.consume({ key: "1.2.3.4", policy: "strict" })
    ).resolves.toHaveProperty("remaining", 1);
    await expect(
      store.consume({ key: "1.2.3.4", policy: "strict" })
    ).resolves.toHaveProperty("remaining", 0);

    const fourth = await store.consume({ key: "1.2.3.4", policy: "strict" });

    // A refusal is a value, never a throw.
    expect(fourth.success).toBeFalsy();
    expect(fourth.remaining).toBe(0);
  });
});
