import type { KvEnv, Policy } from "../provider";

// The two bindings behind `cloudflare.contract.test.ts`, with a clock the test can move. The
// same cases run on Miniflare's bindings there too. The KV half refuses what the platform refuses, with the limits and the
// messages of Miniflare's `workers/kv/namespace.worker`: a TTL under 60 seconds, a `list`
// limit over 1000 and a value over 25 MiB.

const MAX_LIST_KEYS = 1000;
const MIN_TTL_SECONDS = 60;
const MAX_VALUE_BYTES = 25 * 1024 * 1024;

interface Entry {
  value: string;
  expiresAt: number;
}

interface ListOptions {
  cursor?: string;
  limit?: number;
  prefix?: string;
}

function refuse(verb: string, status: number, text: string): Promise<never> {
  return Promise.reject(new Error(`KV ${verb} failed: ${status} ${text}`));
}

/** A KV namespace that keeps its entries in memory and expires them on `Date.now()`. */
export function namespaceFake() {
  const entries = new Map<string, Entry>();

  function live(key: string): Entry | undefined {
    const entry = entries.get(key);
    return entry && Date.now() < entry.expiresAt ? entry : undefined;
  }

  return {
    delete(key: string): Promise<void> {
      entries.delete(key);
      return Promise.resolve();
    },

    get(key: string): Promise<string | null> {
      return Promise.resolve(live(key)?.value ?? null);
    },

    list(options: ListOptions = {}): Promise<unknown> {
      const limit = options.limit ?? MAX_LIST_KEYS;
      if (limit < 1 || limit > MAX_LIST_KEYS) {
        return refuse(
          "GET",
          400,
          `Invalid key_count_limit of ${limit}. Please specify an integer less than ${MAX_LIST_KEYS}.`
        );
      }
      const names = [...entries.keys()]
        .filter((key) => key.startsWith(options.prefix ?? "") && live(key))
        .toSorted();
      const start = Number(options.cursor ?? "0");
      const end = start + limit;
      const keys = names.slice(start, end).map((name) => ({ name }));
      return Promise.resolve(
        end >= names.length
          ? { keys, list_complete: true }
          : { cursor: String(end), keys, list_complete: false }
      );
    },

    put(
      key: string,
      value: string,
      options: { expirationTtl?: number } = {}
    ): Promise<void> {
      const { expirationTtl } = options;
      if (expirationTtl !== undefined && expirationTtl < MIN_TTL_SECONDS) {
        return refuse(
          "PUT",
          400,
          `Invalid expiration_ttl of ${expirationTtl}. Expiration TTL must be at least ${MIN_TTL_SECONDS}.`
        );
      }
      const { length } = new TextEncoder().encode(value);
      if (length > MAX_VALUE_BYTES) {
        return refuse(
          "PUT",
          413,
          `Value length of ${length} exceeds limit of ${MAX_VALUE_BYTES}.`
        );
      }
      entries.set(key, {
        expiresAt:
          expirationTtl === undefined
            ? Infinity
            : Date.now() + expirationTtl * 1000,
        value,
      });
      return Promise.resolve();
    },
  };
}

/** A Rate Limiting binding: a fixed window for each key, and `{ success }` alone. */
function limiterFake(policy: Policy) {
  const counts = new Map<string, number>();
  return {
    limit({ key }: { key: string }): Promise<{ success: boolean }> {
      const window = Math.floor(Date.now() / (policy.periodSeconds * 1000));
      const bucket = `${window}:${key}`;
      const count = (counts.get(bucket) ?? 0) + 1;
      counts.set(bucket, count);
      return Promise.resolve({ success: count <= policy.limit });
    },
  };
}

function bindingName(policy: Policy): string {
  return `RL_${policy.name.toUpperCase()}`;
}

/** An env with a namespace and a limiter for each policy, all empty. */
export function envFake(policies: Policy[]): KvEnv {
  return {
    KV: namespaceFake(),
    ...Object.fromEntries(
      policies.map((policy) => [bindingName(policy), limiterFake(policy)])
    ),
  };
}

/** An env whose every binding call rejects with `error`. */
export function failingEnv(policies: Policy[], error: Error): KvEnv {
  const fail = () => Promise.reject(error);
  return {
    KV: { delete: fail, get: fail, list: fail, put: fail },
    ...Object.fromEntries(
      policies.map((policy) => [bindingName(policy), { limit: fail }])
    ),
  };
}
