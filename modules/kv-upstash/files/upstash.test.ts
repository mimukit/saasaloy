// Tests for the Upstash provider: the SCAN cursor over 2,500 keys, the glob the `MATCH`
// argument carries, the fixed-window counter behind `consume`, the error table, and the
// three preconditions that throw before a request leaves.
//
// Nothing here reaches Upstash, and `@upstash/redis` is not installed in this repo. The
// provider builds its client through a dynamic `await import()` and takes an already-built
// one through `UpstashKvOptions.client`, so passing the fake below never triggers the
// import. Everything else is real: `../index` and `../provider` resolve through the shims
// beside this module to the actual `packages/kv` core, so these assertions go through the
// same key building, JSON encoding, size cap and TTL floor a deployed Worker uses.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { upstash } from "./upstash.ts";
import { fake } from "./upstash.fake.ts";
import type { Call, Fake } from "./upstash.fake.ts";
import type { UpstashRedisClient } from "./upstash.ts";
import { defineKv, definePolicy } from "../index.ts";
import { KvError } from "../provider.ts";
import type { KvClient } from "../index.ts";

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
  assert.equal(matching.length, 1, `expected one ${name} call`);
  return (matching[0] as Call).args;
}

describe("upstash kv provider", () => {
  it("selects on KV_PROVIDER and round-trips a value through the core", async () => {
    const redis = fake();
    const store = client(redis);
    assert.equal(store.provider, "upstash");

    const key = store.key({ namespace: "widget", parts: ["w_1"] });
    assert.equal(key, "app:widget:w_1");

    assert.equal(await store.get(key), null);
    await store.set(key, { count: 2, name: "hello" });
    assert.deepEqual(await store.get(key), { count: 2, name: "hello" });

    // The core owns the JSON, so what reaches Redis is the encoded string and nothing
    // else. This is what `automaticDeserialization: false` protects.
    assert.equal(redis.entries.get(key), '{"count":2,"name":"hello"}');

    await store.delete(key);
    assert.equal(await store.get(key), null);
  });

  it("passes `ex` only when the call carries a TTL", async () => {
    const redis = fake();
    const store = client(redis);

    await store.set("app:ttl:none", "kept");
    assert.deepEqual(onlyCall(redis, "set"), [
      "app:ttl:none",
      '"kept"',
      undefined,
    ]);

    redis.calls.length = 0;
    await store.set("app:ttl:hour", "kept", { ttlSeconds: 3600 });
    assert.deepEqual(onlyCall(redis, "set"), [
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
    assert.deepEqual(first.keys, []);
    // Empty, and not the end. A caller that stops here misses both keys.
    assert.equal(first.complete, false);
    assert.equal(typeof first.cursor, "string");

    const keys: string[] = [];
    let cursor = first.cursor;
    while (cursor !== undefined) {
      const page = await store.list({
        cursor,
        limit: 10,
        prefix: "app:wanted:",
      });
      keys.push(...page.keys);
      cursor = page.cursor;
    }
    assert.deepEqual(keys, ["app:wanted:1", "app:wanted:2"]);
  });

  it("scopes the MATCH glob with KV_KEY_PREFIX", async () => {
    const redis = fake();
    await client(redis).list({});
    assert.deepEqual(onlyCall(redis, "scan"), ["0", { match: "app:*" }]);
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
    assert.equal(prefix, "app:cache:");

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

    assert.deepEqual(keys.toSorted(), [first, second]);
    const scan = redis.calls.find((call) => call.name === "scan");
    assert.deepEqual(scan?.args[1], { match: "app:cache:*" });
  });

  it("keeps a prefix shorter than KV_KEY_PREFIX inside this project", async () => {
    const redis = fake();
    await client(redis).list({ prefix: "ap" });
    assert.deepEqual(onlyCall(redis, "scan"), ["0", { match: "app:*" }]);
  });

  it("answers a prefix outside KV_KEY_PREFIX with no keys and no request", async () => {
    const redis = fake();
    const page = await client(redis).list({ prefix: "other:" });
    assert.deepEqual(page, { complete: true, keys: [] });
    assert.deepEqual(redis.calls, []);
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
    assert.deepEqual(page.keys, ["a[1]:cache:*raw"]);
    assert.deepEqual(onlyCall(redis, "scan")[1], {
      match: String.raw`a\[1\]:cache:\**`,
    });
  });

  it("passes the caller's limit through as SCAN's COUNT", async () => {
    const redis = fake();
    await client(redis).list({ limit: 250, prefix: "app:x:" });
    assert.deepEqual(onlyCall(redis, "scan"), [
      "0",
      { count: 250, match: "app:x:*" },
    ]);
  });

  it("counts a fixed window in consume, and reports remaining and resetAt", async () => {
    const redis = fake();
    const store = client(redis);
    const before = Date.now();

    const first = await store.consume({ key: "1.2.3.4", policy: "strict" });
    assert.equal(first.success, true);
    assert.equal(first.remaining, 2);
    assert.ok((first.resetAt ?? 0) > before);

    assert.equal(
      (await store.consume({ key: "1.2.3.4", policy: "strict" })).remaining,
      1
    );
    assert.equal(
      (await store.consume({ key: "1.2.3.4", policy: "strict" })).remaining,
      0
    );

    const fourth = await store.consume({ key: "1.2.3.4", policy: "strict" });
    // A refusal is a value, never a throw.
    assert.equal(fourth.success, false);
    assert.equal(fourth.remaining, 0);
  });

  it("puts KV_KEY_PREFIX and the policy name in the bucket key", async () => {
    const redis = fake();
    const store = client(redis);

    await store.consume({ key: "1.2.3.4", policy: "strict" });
    const [, keys, args] = onlyCall(redis, "eval");
    assert.deepEqual(keys, ["app:rl:strict:1.2.3.4"]);
    assert.deepEqual(args, [60]);

    // A second policy over the same IP counts in its own bucket.
    await store.consume({ key: "1.2.3.4", policy: "loose" });
    assert.equal(redis.entries.get("app:rl:strict:1.2.3.4"), "1");
    assert.equal(redis.entries.get("app:rl:loose:1.2.3.4"), "1");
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

      await assert.rejects(
        () => store.consume({ key: "1.2.3.4", policy: "strict" }),
        (error: unknown) => {
          assert.ok(error instanceof KvError);
          assert.equal(error.code, "provider_error");
          assert.equal(error.retryable, false);
          return true;
        }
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

      await assert.rejects(
        () => store.get("k"),
        (error: unknown) => {
          assert.ok(error instanceof KvError);
          assert.equal(error.code, "provider_error");
          assert.match(error.message, /KV_KEY_PREFIX/);
          return true;
        }
      );
      // Nothing left for Upstash.
      assert.deepEqual(redis.calls, []);
    });

    it("throws provider_error naming KV_KEY_PREFIX when it is unset", async () => {
      const store = client(fake(), { KV_PROVIDER: "upstash" });
      await assert.rejects(
        () => store.list({}),
        (error: unknown) => {
          assert.ok(error instanceof KvError);
          assert.match(error.message, /KV_KEY_PREFIX/);
          return true;
        }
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

      await assert.rejects(() => store.get("app:k"), /UPSTASH_REDIS_REST_URL/);
      // The same env object, now complete. A cached rejection would name the URL again;
      // a fresh build passes the secret check and fails later, on the absent package.
      env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
      await assert.rejects(
        () => store.get("app:k"),
        (error: unknown) => {
          assert.ok(error instanceof KvError);
          assert.doesNotMatch(error.message, /No `UPSTASH_REDIS_REST_URL`/);
          return true;
        }
      );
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

        await assert.rejects(
          () => store.get("app:k"),
          (error: unknown) => {
            assert.ok(error instanceof KvError);
            assert.equal(error.code, "provider_error");
            assert.match(error.message, new RegExp(name));
            return true;
          }
        );
      });
    }
  });
});
