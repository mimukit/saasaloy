// The planted faults of the `kv` contract suite. See `prove.ts`.

import { vi } from "vitest";
import { memory as memoryKv } from "../../../../modules/kv-memory/files/memory.ts";
import { KvError } from "../../../../modules/kv/files/src/provider.ts";
import type { KvProvider } from "../../../../modules/kv/files/src/provider.ts";
import { kvContract } from "../../../../modules/kv/files/src/testing/contract.ts";
import type { KvContractOptions } from "../../../../modules/kv/files/src/testing/contract.ts";
import { prove, WORKER_FAULTS } from "./prove.ts";
import type { Faults } from "./prove.ts";

const real = memoryKv();
let now = Date.now();
vi.spyOn(Date, "now").mockImplementation(() => now);

const failing = (answer: Error, mapped = true): KvProvider => {
  const fail = () =>
    Promise.reject(
      mapped
        ? new KvError("rate_limited", answer.message, {
            cause: answer,
            providerCode: "429",
            retryable: true,
          })
        : answer
    );
  return {
    consume: fail,
    delete: fail,
    get: fail,
    list: fail,
    minTtlSeconds: 1,
    name: "failing",
    set: fail,
  };
};
const optionsWith = (
  make: (exports: Faults) => unknown,
  mapped = true
): KvContractOptions => ({
  advance: (seconds) => {
    now += seconds * 1000;
  },
  failures: {
    recorded: [
      {
        answer: new Error("429"),
        code: "rate_limited",
        name: "a rate limit",
        providerCode: "429",
        retryable: true,
      },
    ],
    subject: (answer) => ({ provider: failing(answer, mapped) }),
  },
  http: {
    absent: { body: null },
    env: {},
    worker: {
      make: make as (exports: object) => KvProvider,
      module: WORKER_FAULTS,
    },
  },
});
// The fault module's `get` answers its result, and the good half reads `null`.
const good = optionsWith(
  (exports) =>
    ({
      ...exports.followsRedirects(),
      get: async () => {
        await exports.followsRedirects().get();
        return null;
      },
    }) as unknown
);
const plant = (change: Partial<KvProvider>) => () =>
  kvContract("fault", () => ({ ...real, ...change }), good);

prove("kv", () => kvContract("good", () => real, good), [
  [
    "declares a name, a TTL floor and a legal value limit",
    plant({ name: " " }),
  ],
  [
    "returns null for a key that was never written",
    plant({ get: async (env, key) => (await real.get(env, key)) ?? '""' }),
  ],
  [
    "returns exactly the value it was given",
    plant({
      set: (env, key, value, given) =>
        real.set(env, key, value.replaceAll("\\\\", ""), given),
    }),
  ],
  [
    "keeps a string that looks like JSON a string",
    plant({
      get: async (env, key) =>
        (await real.get(env, key))?.replace(/^"(\d+)"$/, "$1") ?? null,
    }),
  ],
  [
    "replaces the value on a second write",
    plant({
      set: async (env, key, value, given) => {
        if ((await real.get(env, key)) === null) {
          await real.set(env, key, value, given);
        }
      },
    }),
  ],
  [
    "deletes a key, and deleting an absent key succeeds",
    plant({ delete: () => Promise.resolve() }),
  ],
  [
    "accepts its own floor",
    plant({
      set: (env, key, value, given) =>
        given?.ttlSeconds === undefined
          ? real.set(env, key, value, given)
          : Promise.reject(new KvError("invalid_ttl", "too short")),
    }),
  ],
  [
    "refuses a TTL under the floor and writes nothing",
    // The core refuses the TTL first, so the fault is a store that holds a value anyway.
    plant({ get: async (env, key) => (await real.get(env, key)) ?? '"no"' }),
  ],
  [
    "drops the entry when the TTL ends",
    plant({ set: (env, key, value) => real.set(env, key, value, {}) }),
  ],
  [
    "keeps an entry that a later write gave no TTL",
    plant({
      set: (env, key, value, given) =>
        real.set(env, key, value, {
          ttlSeconds: given.ttlSeconds ?? 1,
        }),
    }),
  ],
  [
    "stores a value close to it",
    plant({
      set: (env, key, value, given) =>
        value.length > 1_000_000
          ? Promise.reject(new KvError("too_large", "over 1 MB"))
          : real.set(env, key, value, given),
    }),
  ],
  [
    "refuses a value over it and keeps the old one",
    // The core refuses the value first, so the fault is a store that loses the old one.
    plant({
      get: async (env, key) =>
        (await real.get(env, key)) === '"old"' ? null : real.get(env, key),
    }),
  ],
  [
    "returns every key under a prefix, whole, and no other key",
    plant({
      list: async (env, given) => {
        const page = await real.list(env, given);
        return { ...page, keys: page.keys.map((key) => key.slice(1)) };
      },
    }),
  ],
  [
    "returns the same keys with a limit of",
    plant({
      list: async (env, given) => {
        const { keys } = await real.list(env, given);
        return { complete: true, keys };
      },
    }),
  ],
  [
    "includes every key of the project when there is no prefix",
    plant({
      list: (env, given) =>
        given.prefix === undefined
          ? Promise.resolve({ complete: true, keys: [] })
          : real.list(env, given),
    }),
  ],
  [
    "reads the prefix as plain text, not as a pattern",
    plant({
      list: async (env, { prefix = "", ...given }) => {
        const page = await real.list(env, given);
        const pattern = new RegExp(
          `^${prefix.replaceAll("*", ".*").replaceAll("?", ".")}`
        );
        return {
          ...page,
          keys: page.keys.filter((key) => pattern.test(key)),
        };
      },
    }),
  ],
  [
    "ends on a prefix that matches nothing",
    plant({
      list: async (env, given) => {
        const page = await real.list(env, given);
        return page.keys.length === 0 ? real.list(env, {}) : page;
      },
    }),
  ],
  [
    "allows the budget, then refuses with a value",
    plant({ consume: () => Promise.resolve({ success: true }) }),
  ],
  [
    "gives each key and each policy a budget of its own",
    plant({
      consume: (env, request) =>
        real.consume?.(env, { ...request, key: "shared" }) ??
        Promise.reject(new Error("unreachable")),
    }),
  ],
  [
    "restores the budget in the next window",
    plant({
      consume: (() => {
        const used = new Map<string, number>();
        return (_env, { key, policy }) => {
          const id = `${policy.name}:${key}`;
          const count = (used.get(id) ?? 0) + 1;
          used.set(id, count);
          return Promise.resolve({ success: count <= policy.limit });
        };
      })() as KvProvider["consume"],
    }),
  ],
  [
    "maps a rate limit to rate_limited on every call",
    () =>
      kvContract("fault", () => real, {
        ...good,
        failures: optionsWith(() => real, false).failures,
      }),
  ],
  [
    "reads a key",
    () =>
      kvContract(
        "fault",
        () => real,
        optionsWith((exports) => exports.refusesReadsInWorkers())
      ),
  ],
]);
