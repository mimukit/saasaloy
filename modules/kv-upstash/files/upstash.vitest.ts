// Tests for the Upstash provider: the SCAN cursor over 2,500 keys, the glob the `MATCH`
// argument carries, the fixed-window counter behind `consume`, the error table, and the
// three preconditions that throw before a request leaves.
//
// The provider builds its client through a dynamic `await import()` and takes an
// already-built one through `UpstashKvOptions.client`, so passing the fake below never
// triggers the import. Everything else is real, so these assertions go
// through the same key building, JSON encoding, size cap and TTL floor a deployed Worker
// uses.

import { describe, expect, it, vi } from "vitest";
import { upstash } from "./upstash";
import { fake } from "./upstash.fake";
import type { Call, Fake } from "./upstash.fake";
import type { UpstashRedisClient } from "./upstash";
import { defineKv, definePolicy } from "../index";
import { KvError } from "../provider";
import type { KvClient } from "../index";

// The provider builds its own client only when no test hands it one. This stands in for the
// SDK, so that path opens no connection.
vi.mock(
  import("@upstash/redis/cloudflare"),
  () =>
    ({
      Redis: function Redis() {
        return { get: () => Promise.resolve(null) };
      },
    }) as never
);

const ENV = { KV_KEY_PREFIX: "app:", KV_PROVIDER: "upstash" };

const STRICT = definePolicy({ limit: 3, name: "strict", periodSeconds: 60 });
const LOOSE = definePolicy({ limit: 100, name: "loose", periodSeconds: 60 });

function client(
  redis: UpstashRedisClient,
  env: Record<string, unknown> = ENV
): KvClient {
  return defineKv({
    policies: [LOOSE, STRICT],
    providers: [upstash({ client: redis })],
  }).create(env);
}

/** The arguments of the one call to `name`, which must be the only one. */
function onlyCall(redis: Fake, name: string): unknown[] {
  const matching = redis.calls.filter((call) => call.name === name);

  expect(matching).toHaveLength(1);

  return (matching[0] as Call).args;
}

describe("upstash kv provider", () => {
  it("selects on KV_PROVIDER and round-trips a value through the core", async () => {
    const redis = fake();
    const store = client(redis);

    expect(store.provider).toBe("upstash");

    const key = store.key({ namespace: "widget", parts: ["w_1"] });

    expect(key).toBe("app:widget:w_1");

    await expect(store.get(key)).resolves.toBeNull();

    await store.set(key, { count: 2, name: "hello" });

    await expect(store.get(key)).resolves.toStrictEqual({
      count: 2,
      name: "hello",
    });

    // The core owns the JSON, so what reaches Redis is the encoded string and nothing
    // else. This is what `automaticDeserialization: false` protects.
    expect(redis.entries.get(key)).toBe('{"count":2,"name":"hello"}');

    await store.delete(key);

    await expect(store.get(key)).resolves.toBeNull();
  });

  it("passes `ex` only when the call carries a TTL", async () => {
    const redis = fake();
    const store = client(redis);

    await store.set("app:ttl:none", "kept");

    expect(onlyCall(redis, "set")).toStrictEqual([
      "app:ttl:none",
      '"kept"',
      undefined,
    ]);

    redis.calls.length = 0;
    await store.set("app:ttl:hour", "kept", { ttlSeconds: 3600 });

    expect(onlyCall(redis, "set")).toStrictEqual([
      "app:ttl:hour",
      '"kept"',
      { ex: 3600 },
    ]);
  });

  it("reports an empty page with a live cursor as incomplete", async () => {
    const redis = fake();
    const store = client(redis);

    // Two matching keys, sorted last, behind 30 keys that match nothing. The first
    // iteration therefore walks a slice holding no match.
    for (let index = 0; index < 30; index += 1) {
      await store.set(`app:other:${String(index).padStart(2, "0")}`, index);
    }
    await store.set("app:wanted:1", 1);
    await store.set("app:wanted:2", 2);

    const first = await store.list({ limit: 10, prefix: "app:wanted:" });

    expect(first.keys).toStrictEqual([]);
    // Empty, and not the end. A caller that stops here misses both keys.
    expect(first.complete).toBe(false);
    expect(first.cursor).toBeTypeOf("string");

    const keys: string[] = [];
    let { cursor } = first;
    while (cursor !== undefined) {
      const page = await store.list({
        cursor,
        limit: 10,
        prefix: "app:wanted:",
      });
      keys.push(...page.keys);
      cursor = page.cursor;
    }

    expect(keys).toStrictEqual(["app:wanted:1", "app:wanted:2"]);
  });

  it("scopes the MATCH glob with KV_KEY_PREFIX", async () => {
    const redis = fake();
    await client(redis).list({});

    expect(onlyCall(redis, "scan")).toStrictEqual(["0", { match: "app:*" }]);
  });

  it("finds the keys under a prefix client.key() produced", async () => {
    const redis = fake();
    const store = client(redis);
    const first = store.key({ namespace: "cache", parts: ["a"] });
    const second = store.key({ namespace: "cache", parts: ["b"] });
    await store.set(first, 1);
    await store.set(second, 2);
    await store.set(store.key({ namespace: "other", parts: ["c"] }), 3);

    // The prefix a caller builds the way the contract says: from `client.key()`, so it
    // already carries KV_KEY_PREFIX. kv-memory and kv-cloudflare read it the same way.
    const prefix = store.key({ namespace: "cache", parts: ["x"] }).slice(0, -1);

    expect(prefix).toBe("app:cache:");

    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await store.list({
        prefix,
        ...(cursor === undefined ? {} : { cursor }),
      });
      keys.push(...page.keys);
      cursor = page.cursor;
    } while (cursor !== undefined);

    expect(keys.toSorted()).toStrictEqual([first, second]);

    const scan = redis.calls.find((call) => call.name === "scan");

    expect(scan?.args[1]).toStrictEqual({ match: "app:cache:*" });
  });

  it("keeps a prefix shorter than KV_KEY_PREFIX inside this project", async () => {
    const redis = fake();
    await client(redis).list({ prefix: "ap" });

    expect(onlyCall(redis, "scan")).toStrictEqual(["0", { match: "app:*" }]);
  });

  it("answers a prefix outside KV_KEY_PREFIX with no keys and no request", async () => {
    const redis = fake();
    const page = await client(redis).list({ prefix: "other:" });

    expect(page).toStrictEqual({ complete: true, keys: [] });
    expect(redis.calls).toStrictEqual([]);
  });

  it("escapes glob characters in the prefix and in KV_KEY_PREFIX", async () => {
    const redis = fake();
    const env = { ...ENV, KV_KEY_PREFIX: "a[1]:" };
    const store = client(redis, env);

    await store.set("a[1]:cache:*raw", "mine");
    await store.set("a[1]:cacheX:other", "theirs");

    const page = await store.list({ prefix: "a[1]:cache:*" });

    // Without the escape, `[1]` is a character class and `*` matches anything, so both
    // keys would come back.
    expect(page.keys).toStrictEqual(["a[1]:cache:*raw"]);
    expect(onlyCall(redis, "scan")[1]).toStrictEqual({
      match: String.raw`a\[1\]:cache:\**`,
    });
  });

  it("passes the caller's limit through as SCAN's COUNT", async () => {
    const redis = fake();
    await client(redis).list({ limit: 250, prefix: "app:x:" });

    expect(onlyCall(redis, "scan")).toStrictEqual([
      "0",
      { count: 250, match: "app:x:*" },
    ]);
  });

  it("counts a fixed window in consume, and reports remaining and resetAt", async () => {
    const redis = fake();
    const store = client(redis);
    const before = Date.now();

    const first = await store.consume({ key: "1.2.3.4", policy: "strict" });

    expect(first.success).toBe(true);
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
    expect(fourth.success).toBe(false);
    expect(fourth.remaining).toBe(0);
  });

  it("puts KV_KEY_PREFIX and the policy name in the bucket key", async () => {
    const redis = fake();
    const store = client(redis);

    await store.consume({ key: "1.2.3.4", policy: "strict" });
    const [, keys, args] = onlyCall(redis, "eval");

    expect(keys).toStrictEqual(["app:rl:strict:1.2.3.4"]);
    expect(args).toStrictEqual([60]);

    // A second policy over the same IP counts in its own bucket.
    await store.consume({ key: "1.2.3.4", policy: "loose" });

    expect(redis.entries.get("app:rl:strict:1.2.3.4")).toBe("1");
    expect(redis.entries.get("app:rl:loose:1.2.3.4")).toBe("1");
  });

  describe("error mapping", () => {
    it("refuses a limiter reply that is not two numbers", async () => {
      const store = client(
        fake({
          eval(): Promise<unknown> {
            return Promise.resolve(["many", "soon"]);
          },
        })
      );

      await expect(() =>
        store.consume({ key: "1.2.3.4", policy: "strict" })
      ).rejects.toThrow(
        expect.toSatisfy((error: unknown) => {
          expect.assert(error instanceof KvError);
          expect(error.code).toBe("provider_error");
          expect(error.retryable).toBe(false);

          return true;
        })
      );
    });
  });

  describe("preconditions", () => {
    it("throws provider_error naming KV_KEY_PREFIX when it is empty", async () => {
      const redis = fake();
      const store = client(redis, {
        KV_KEY_PREFIX: "",
        KV_PROVIDER: "upstash",
      });

      await expect(() => store.get("k")).rejects.toThrow(
        expect.toSatisfy((error: unknown) => {
          expect.assert(error instanceof KvError);
          expect(error.code).toBe("provider_error");
          expect(error.message).toMatch(/KV_KEY_PREFIX/);

          return true;
        })
      );
      // Nothing left for Upstash.
      expect(redis.calls).toStrictEqual([]);
    });

    it("throws provider_error naming KV_KEY_PREFIX when it is unset", async () => {
      const store = client(fake(), { KV_PROVIDER: "upstash" });

      await expect(() => store.list({})).rejects.toThrow(
        expect.toSatisfy((error: unknown) => {
          expect.assert(error instanceof KvError);
          expect(error.message).toMatch(/KV_KEY_PREFIX/);

          return true;
        })
      );
    });

    it("does not cache a failed client build", async () => {
      const env: Record<string, unknown> = {
        KV_KEY_PREFIX: "app:",
        KV_PROVIDER: "upstash",
        UPSTASH_REDIS_REST_TOKEN: "token",
      };
      const store = defineKv({ policies: [], providers: [upstash()] }).create(
        env
      );

      await expect(() => store.get("app:k")).rejects.toThrow(
        /UPSTASH_REDIS_REST_URL/
      );

      // The same env object, now complete. A cached rejection would name the URL again.
      env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";

      await expect(store.get("app:k")).resolves.toBeNull();
    });

    for (const name of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"]) {
      it(`throws provider_error naming ${name} when it is missing`, async () => {
        // No injected client here, so the provider takes the build path and checks the
        // two secrets. It throws before the dynamic import, which is what keeps this
        // test runnable with `@upstash/redis` absent from the repo.
        const env: Record<string, unknown> = {
          KV_KEY_PREFIX: "app:",
          KV_PROVIDER: "upstash",
          UPSTASH_REDIS_REST_TOKEN: "token",
          UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
        };
        delete env[name];

        const store = defineKv({
          policies: [],
          providers: [upstash()],
        }).create(env);

        await expect(() => store.get("app:k")).rejects.toThrow(
          expect.toSatisfy((error: unknown) => {
            expect.assert(error instanceof KvError);
            expect(error.code).toBe("provider_error");
            expect(error.message).toMatch(new RegExp(name));

            return true;
          })
        );
      });
    }
  });
});
