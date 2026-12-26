import { openWorker } from "@repo/workers-testing";
import type {
  VendorScript,
  WorkerModule,
  WorkerRunner,
} from "@repo/workers-testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { defineKv, definePolicy, MAX_VALUE_BYTES } from "../define";
import { KvError } from "../provider";
import type { KvClient } from "../define";
import type { KvEnv, KvErrorCode, KvProvider } from "../provider";

// The cases every `kv` provider passes, written once. Call it from a test file beside your
// provider, such as `src/providers/mine.contract.test.ts`:
//
// ```ts
// import { kvContract } from "../testing/contract";
// import { mine } from "./mine";
//
// kvContract("mine", () => mine());
// ```
//
// Each case drives the provider through `defineKv`, so it sees what a route sees. Assert
// only what `provider.ts` promises here: a fact about one vendor (its page size, the exact
// arguments it sends) belongs in that provider's own test.
//
// A provider that calls its store over HTTP passes `http` as well. The suite then reads one key
// from the real Workers runtime, whose `fetch` refuses options that Node accepts.
//
// This file ships only while the project's testing mode is on. Import it from test files.

/**
 * One vendor failure, and what the provider must turn it into. Record one that the
 * provider does not know too: it must become `provider_error` and not be retryable.
 */
export interface KvVendorFailure<Answer = Error> {
  /** What happened, for the test name, such as "429 over the write limit". */
  name: string;
  /**
   * What the vendor gives back, copied from a real failure: the `Error` its client throws,
   * or for a provider on plain `fetch` the status and the body.
   */
  answer: Answer;
  code: KvErrorCode;
  retryable: boolean;
  /** Omit when the failure carries no code of the vendor's own. */
  providerCode?: string;
}

/** A provider and the env it reads. */
export interface KvContractSubject {
  provider: KvProvider;
  env?: KvEnv;
}

export interface KvHttp {
  /** The env the provider reads. Nothing in it reaches a real store. */
  env: KvEnv;
  /** What the store answers to a read of a key nobody wrote. */
  absent: VendorScript;
  /** The provider's file and how to build it, for the read in the Workers runtime. */
  worker: WorkerModule<KvProvider>;
}

export interface KvContractOptions<Answer = Error> {
  /**
   * The env the provider reads: its binding, its secrets. Called once for each case, so a
   * fake store starts empty. The suite sets `KV_PROVIDER`, and sets `KV_KEY_PREFIX` unless
   * the env has one. A provider with a named limiter for each policy needs one for
   * `CONTRACT_POLICIES`.
   */
  env?: () => KvEnv | Promise<KvEnv>;
  /**
   * Move the store's clock forward. Without it the suite waits in real time for a TTL of
   * one or two seconds, and skips the cases that would wait longer.
   */
  advance?: (seconds: number) => void | Promise<void>;
  /** Recorded vendor failures. They need no account and no network. */
  failures?: {
    /** A provider for which **every** vendor call fails with `answer`. */
    subject: (answer: Answer) => KvContractSubject;
    recorded: KvVendorFailure<Answer>[];
  };
  http?: KvHttp;
}

/** The budgets the limiter cases spend. 60 seconds is a period every provider accepts. */
export const CONTRACT_POLICIES = [
  definePolicy({ limit: 3, name: "contract_a", periodSeconds: 60 }),
  definePolicy({ limit: 3, name: "contract_b", periodSeconds: 60 }),
];

const [POLICY, OTHER_POLICY] = CONTRACT_POLICIES as [
  (typeof CONTRACT_POLICIES)[number],
  (typeof CONTRACT_POLICIES)[number],
];

/** The longest TTL worth waiting for on a real clock. */
const MAX_WAIT_SECONDS = 2;

/** More pages than any case needs, so a cursor that never advances fails, not hangs. */
const MAX_PAGES = 10_000;

/** Register the shared cases for one provider. */
export function kvContract<Answer = Error>(
  name: string,
  makeProvider: () => KvProvider,
  options: KvContractOptions<Answer> = {}
): void {
  const { advance, failures } = options;

  async function open(): Promise<{ provider: KvProvider; store: KvClient }> {
    const provider = makeProvider();
    return { provider, store: connect(provider, await options.env?.()) };
  }

  const declared = makeProvider();
  const shortestTtl = Math.max(1, declared.minTtlSeconds);
  const canExpire = advance !== undefined || shortestTtl <= MAX_WAIT_SECONDS;

  async function pass(seconds: number): Promise<void> {
    await (advance === undefined ? sleep(seconds * 1000) : advance(seconds));
  }

  describe(`${name}: the kv provider contract`, () => {
    it("declares a name, a TTL floor and a legal value limit", () => {
      expect(declared.name).toMatch(/\S/);
      expect(Number.isInteger(declared.minTtlSeconds)).toBeTruthy();
      expect(declared.minTtlSeconds).toBeGreaterThanOrEqual(0);

      const limit = declared.maxValueBytes ?? MAX_VALUE_BYTES;
      expect(Number.isInteger(limit)).toBeTruthy();
      expect(limit).toBeGreaterThan(0);
    });

    describe("get, set and delete", () => {
      it("returns null for a key that was never written", async () => {
        const { store } = await open();
        await expect(store.get(newKey(store))).resolves.toBeNull();
      });

      it("returns exactly the value it was given", async () => {
        const { store } = await open();
        const key = newKey(store);
        const value = { nested: ['quo"te', "back\\slash", "নমস্কার 👋"], n: 1 };

        await store.set(key, value);
        await expect(store.get(key)).resolves.toStrictEqual(value);
      });

      // A client that parses JSON on its own turns the stored `"42"` into a number.
      it("keeps a string that looks like JSON a string", async () => {
        const { store } = await open();
        const key = newKey(store);

        await store.set(key, "42");
        await expect(store.get(key)).resolves.toBe("42");
      });

      it("replaces the value on a second write", async () => {
        const { store } = await open();
        const key = newKey(store);

        await store.set(key, "first");
        await store.set(key, "second");
        await expect(store.get(key)).resolves.toBe("second");
      });

      it("deletes a key, and deleting an absent key succeeds", async () => {
        const { store } = await open();
        const key = newKey(store);

        await store.set(key, "here");
        await store.delete(key);
        await expect(store.get(key)).resolves.toBeNull();
        await expect(store.delete(key)).resolves.toBeUndefined();
      });
    });

    describe("the TTL", () => {
      it("accepts its own floor", async () => {
        const { store } = await open();
        const key = newKey(store);

        await store.set(key, "here", { ttlSeconds: shortestTtl });
        await expect(store.get(key)).resolves.toBe("here");
      });

      it("refuses a TTL under the floor and writes nothing", async () => {
        const { store } = await open();
        const key = newKey(store);

        await expect(
          store.set(key, "no", { ttlSeconds: shortestTtl - 1 })
        ).rejects.toMatchObject({ code: "invalid_ttl" });
        await expect(store.get(key)).resolves.toBeNull();
      });

      it.runIf(canExpire)("drops the entry when the TTL ends", async () => {
        const { store } = await open();
        const key = newKey(store);

        await store.set(key, "here", { ttlSeconds: shortestTtl });
        await pass(shortestTtl + 0.1);
        await expect(store.get(key)).resolves.toBeNull();
      });

      it.runIf(canExpire)(
        "keeps an entry that a later write gave no TTL",
        async () => {
          const { store } = await open();
          const key = newKey(store);

          await store.set(key, "short", { ttlSeconds: shortestTtl });
          await store.set(key, "kept");
          await pass(shortestTtl + 0.1);
          await expect(store.get(key)).resolves.toBe("kept");
        }
      );
    });

    describe("the value limit", () => {
      // Not the exact limit: a store may count the whole request, not the value alone.
      it("stores a value close to it", async () => {
        const { store } = await open();
        const key = newKey(store);
        const limit = valueLimit(declared);
        const value = "x".repeat(Math.floor(limit * 0.9));

        await store.set(key, value);
        // Compared outside `expect`, which would print megabytes on a failure.
        const stored = await store.get<string>(key);
        expect(stored === value).toBeTruthy();
      });

      it("refuses a value over it and keeps the old one", async () => {
        const { provider, store } = await open();
        const key = newKey(store);
        const limit = valueLimit(provider);

        await store.set(key, "old");
        // JSON adds two quotes, so this is one byte over.
        await expect(
          store.set(key, "x".repeat(limit - 1))
        ).rejects.toMatchObject({ code: "too_large" });
        await expect(store.get(key)).resolves.toBe("old");
      });
    });

    describe("list", () => {
      it("returns every key under a prefix, whole, and no other key", async () => {
        const { store } = await open();
        const run = newRun();
        const wanted = keysIn(store, run, 25);
        const outside = [
          store.key({ namespace: `${run}x`, parts: ["near"] }),
          store.key({ namespace: "other", parts: [run] }),
        ];
        await writeAll(store, [...wanted, ...outside]);

        const found = await listAll(store, { prefix: prefixOf(store, run) });
        expect(found).toStrictEqual(wanted.toSorted());
        await expect(store.get(found[0] as string)).resolves.toBe("v");
      });

      // `limit` is a hint, so the cases check what the pages add up to, never one page.
      it.each([1, 10, 5000])(
        "returns the same keys with a limit of %i",
        async (limit) => {
          const { store } = await open();
          const run = newRun();
          const wanted = keysIn(store, run, 25);
          await writeAll(store, wanted);

          await expect(
            listAll(store, { limit, prefix: prefixOf(store, run) })
          ).resolves.toStrictEqual(wanted.toSorted());
        }
      );

      it("includes every key of the project when there is no prefix", async () => {
        const { store } = await open();
        const wanted = keysIn(store, newRun(), 3);
        await writeAll(store, wanted);

        await expect(listAll(store, {})).resolves.toStrictEqual(
          expect.arrayContaining(wanted)
        );
      });

      it("reads the prefix as plain text, not as a pattern", async () => {
        const { store } = await open();
        const run = newRun();
        const literal = store.key({ namespace: run, parts: ["*[a]?", "1"] });
        const lookalike = store.key({ namespace: run, parts: ["xax", "1"] });
        await writeAll(store, [literal, lookalike]);

        await expect(
          listAll(store, { prefix: literal.slice(0, -1) })
        ).resolves.toStrictEqual([literal]);
      });

      it("ends on a prefix that matches nothing", async () => {
        const { store } = await open();
        await writeAll(store, keysIn(store, newRun(), 3));

        await expect(
          listAll(store, { prefix: prefixOf(store, newRun()) })
        ).resolves.toStrictEqual([]);
      });
    });

    describe.runIf(declared.consume !== undefined)("consume", () => {
      it("allows the budget, then refuses with a value", async () => {
        const { store } = await open();
        const key = newRun();

        await awayFromWindowEdge();
        for (let left = POLICY.limit - 1; left >= 0; left -= 1) {
          const result = await store.consume({ key, policy: POLICY.name });
          expect(result.success).toBeTruthy();
          // Optional in the contract, and exact when a provider reports it.
          expect([undefined, left]).toContain(result.remaining);
          expect(result.resetAt ?? Infinity).toBeGreaterThan(Date.now());
        }

        const refused = await store.consume({ key, policy: POLICY.name });
        expect(refused.success).toBeFalsy();
        expect([undefined, 0]).toContain(refused.remaining);
      });

      it("gives each key and each policy a budget of its own", async () => {
        const { store } = await open();
        const key = newRun();

        await awayFromWindowEdge();
        for (let used = 0; used <= POLICY.limit; used += 1) {
          await store.consume({ key, policy: POLICY.name });
        }

        await expect(
          store.consume({ key, policy: POLICY.name })
        ).resolves.toMatchObject({ success: false });
        await expect(
          store.consume({ key: newRun(), policy: POLICY.name })
        ).resolves.toMatchObject({ success: true });
        await expect(
          store.consume({ key, policy: OTHER_POLICY.name })
        ).resolves.toMatchObject({ success: true });
      });

      it.runIf(advance !== undefined)(
        "restores the budget in the next window",
        async () => {
          const { store } = await open();
          const key = newRun();

          for (let used = 0; used <= POLICY.limit; used += 1) {
            await store.consume({ key, policy: POLICY.name });
          }
          await pass(POLICY.periodSeconds + 1);
          await expect(
            store.consume({ key, policy: POLICY.name })
          ).resolves.toMatchObject({ success: true });
        }
      );
    });

    describe.runIf(declared.consume === undefined)("without consume", () => {
      it("refuses a rate limit instead of allowing every call", async () => {
        const { store } = await open();
        await expect(
          store.consume({ key: "k", policy: POLICY.name })
        ).rejects.toMatchObject({ code: "not_supported" });
      });
    });

    const { http } = options;
    if (http !== undefined) {
      describe("in the Workers runtime", () => {
        let runner: WorkerRunner<
          { env: KvEnv; key: string },
          { value: string | null }
        >;

        beforeAll(async () => {
          runner = await openWorker(
            http.worker,
            async (provider, { env, key }) => ({
              value: await provider.get(env, key),
            })
          );
        }, 60_000);

        afterAll(async () => {
          await runner?.close();
        });

        it("reads a key", async () => {
          const { error, requests, value } = await runner.call(
            { env: http.env, key: "contract:run:k" },
            http.absent
          );
          expect(error).toBeUndefined();
          expect(value).toStrictEqual({ value: null });
          expect(requests.length).toBeGreaterThan(0);
        });
      });
    }

    if (failures !== undefined) {
      describe("vendor failures", () => {
        it.each(failures.recorded)(
          "maps $name to $code on every call",
          async ({ answer, code, providerCode, retryable }) => {
            const { env, provider } = failures.subject(answer);
            for (const failure of await failEach(provider, env)) {
              expect(failure).toBeInstanceOf(KvError);
              expect(failure).toMatchObject({ code, retryable });
              expect((failure as KvError).providerCode).toBe(providerCode);
              // The original stays reachable when the vendor's client threw one.
              if (answer instanceof Error) {
                expect((failure as KvError).cause).toBe(answer);
              }
            }
          }
        );
      });
    }
  });
}

function connect(provider: KvProvider, env: KvEnv = {}): KvClient {
  return defineKv({
    policies: CONTRACT_POLICIES,
    providers: [provider],
  }).create({ KV_KEY_PREFIX: "contract:", ...env, KV_PROVIDER: provider.name });
}

/** The limit the core holds this provider to. */
function valueLimit(provider: KvProvider): number {
  return Math.min(provider.maxValueBytes ?? MAX_VALUE_BYTES, MAX_VALUE_BYTES);
}

/** What each call of the provider rejects with. A call that resolves gives `undefined`. */
async function failEach(provider: KvProvider, env?: KvEnv): Promise<unknown[]> {
  const store = connect(provider, env);
  const key = newKey(store);
  const calls = [
    () => store.get(key),
    () => store.set(key, "v"),
    () => store.delete(key),
    () => store.list({ prefix: key }),
    ...(provider.consume === undefined
      ? []
      : [() => store.consume({ key: "k", policy: POLICY.name })]),
  ];

  const caught: unknown[] = [];
  for (const call of calls) {
    try {
      await call();
      caught.push(undefined);
    } catch (error) {
      caught.push(error);
    }
  }
  return caught;
}

/** A name no earlier run used, so a store that outlives the run cannot answer for it. */
function newRun(): string {
  return `run-${crypto.randomUUID()}`;
}

function newKey(store: KvClient): string {
  return store.key({ namespace: newRun(), parts: ["k"] });
}

function keysIn(store: KvClient, namespace: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) =>
    store.key({ namespace, parts: [String(index)] })
  );
}

/** The prefix of a namespace, built from `key()` as the contract tells a caller to. */
function prefixOf(store: KvClient, namespace: string): string {
  return store.key({ namespace, parts: ["x"] }).slice(0, -1);
}

async function writeAll(store: KvClient, keys: string[]): Promise<void> {
  for (const key of keys) {
    await store.set(key, "v");
  }
}

/** Every key `list` returns, sorted, with repeats across pages dropped. */
async function listAll(
  store: KvClient,
  options: { limit?: number; prefix?: string }
): Promise<string[]> {
  const found = new Set<string>();
  let cursor: string | undefined;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await store.list(
      cursor === undefined ? options : { ...options, cursor }
    );
    for (const key of result.keys) {
      found.add(key);
    }
    expect(result.cursor === undefined).toBe(result.complete);
    if (result.complete) {
      return [...found].toSorted();
    }
    ({ cursor } = result);
  }
  throw new Error(`list did not complete in ${MAX_PAGES} pages`);
}

/** A window that ends inside a case restarts the count, and the refusal never comes. */
async function awayFromWindowEdge(): Promise<void> {
  const periodMs = POLICY.periodSeconds * 1000;
  const left = periodMs - (Date.now() % periodMs);
  if (left < 2000) {
    await sleep(left + 10);
  }
}

async function sleep(ms: number): Promise<void> {
  const end = performance.now() + ms;
  await vi.waitUntil(() => performance.now() >= end, { timeout: ms + 1000 });
}
