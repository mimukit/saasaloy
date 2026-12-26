// Tests for the isolate cache behind the web client.

import { describe, expect, it } from "vitest";
import {
  CMS_CACHE_MAX_ENTRIES,
  CMS_CACHE_TTL_SECONDS,
  createTtlCache,
} from "./cache";

function clock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe(createTtlCache, () => {
  it("defaults the web TTL to 60 seconds", () => {
    expect(CMS_CACHE_TTL_SECONDS).toBe(60);
  });

  it("serves a written value until its TTL runs out", () => {
    const time = clock();
    const cache = createTtlCache<string>(time.now);
    cache.write("a", "one", 60);
    time.advance(59_999);

    expect(cache.read("a")).toBe("one");

    time.advance(1);

    expect(cache.read("a")).toBeUndefined();
  });

  it("misses a key it never saw", () => {
    const cache = createTtlCache<string>(clock().now);

    expect(cache.read("nope")).toBeUndefined();
  });

  it("writes nothing when the TTL is 0", () => {
    const cache = createTtlCache<string>(clock().now);
    cache.write("a", "one", 0);

    expect(cache.read("a")).toBeUndefined();
  });

  it("forgets every key on clear", () => {
    const cache = createTtlCache<string>(clock().now);
    cache.write("a", "one", 60);
    cache.write("b", "two", 60);
    cache.clear();

    expect(cache.read("a")).toBeUndefined();
    expect(cache.read("b")).toBeUndefined();
  });

  it("keeps an expired write from coming back after a rewrite", () => {
    const time = clock();
    const cache = createTtlCache<string>(time.now);
    cache.write("a", "one", 60);
    time.advance(61_000);
    cache.write("a", "two", 60);

    expect(cache.read("a")).toBe("two");
  });
});

describe("createTtlCache at its size limit", () => {
  it("drops expired entries first, then the oldest write", () => {
    const time = clock(0);
    const cache = createTtlCache<number>(time.now);
    cache.write("short", 0, 1);
    for (let index = 1; index < CMS_CACHE_MAX_ENTRIES; index += 1) {
      cache.write(`key-${String(index)}`, index, 60);
    }
    time.advance(2000);
    // The cache is full. The expired entry goes, and every live one stays.
    cache.write("next", 1, 60);

    expect(cache.read("key-1")).toBe(1);
    expect(cache.read("next")).toBe(1);

    // Full again, with nothing expired: the oldest write goes.
    cache.write("one-more", 2, 60);

    expect(cache.read("key-1")).toBeUndefined();
    expect(cache.read("key-2")).toBe(2);
    expect(cache.read("one-more")).toBe(2);
  });
});
