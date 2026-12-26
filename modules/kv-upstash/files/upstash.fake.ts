import type { UpstashRedisClient } from "./upstash";

// The Redis stand-in behind `upstash.test.ts` and `upstash.contract.vitest.ts`. Repo-only:
// the descriptor does not list it.

export interface Call {
  args: unknown[];
  name: string;
}

export interface Fake extends UpstashRedisClient {
  calls: Call[];
  entries: Map<string, string>;
  /** When a key expires, in Unix milliseconds. A key without one never does. */
  expiresAt: Map<string, number>;
}

/** How many keys one `SCAN` iteration walks when the caller asks for no `count`. */
const FAKE_SCAN_COUNT = 10;

/**
 * A Redis stand-in: a `Map`, a real glob matcher, and a SCAN cursor that is an index into
 * the sorted keyspace. It walks a fixed slice per call and filters it, so an iteration
 * over a slice holding no match returns an empty page with a live cursor — the case that
 * breaks a caller who pages until a page comes back empty.
 */
export function fake(overrides: Partial<UpstashRedisClient> = {}): Fake {
  const calls: Call[] = [];
  const entries = new Map<string, string>();
  const expiresAt = new Map<string, number>();

  /** Drop what has expired, as Redis does before it answers. */
  function expire(): void {
    for (const [key, at] of expiresAt) {
      if (Date.now() >= at) {
        entries.delete(key);
        expiresAt.delete(key);
      }
    }
  }

  function record(name: string, ...args: unknown[]): void {
    calls.push({ args, name });
    expire();
  }

  const redis: Fake = {
    calls,

    del(...keys: string[]): Promise<number> {
      record("del", ...keys);
      let removed = 0;
      for (const key of keys) {
        expiresAt.delete(key);
        if (entries.delete(key)) {
          removed += 1;
        }
      }
      return Promise.resolve(removed);
    },

    entries,

    expiresAt,

    eval(
      script: string,
      keys: string[],
      args: (number | string)[]
    ): Promise<[number, number]> {
      record("eval", script, keys, args);
      // INCR, then EXPIRE NX, then PTTL — the three the Lua script runs.
      const key = keys[0] as string;
      const count = Number(entries.get(key) ?? "0") + 1;
      entries.set(key, String(count));
      if (!expiresAt.has(key)) {
        expiresAt.set(key, Date.now() + Number(args[0]) * 1000);
      }
      return Promise.resolve([
        count,
        (expiresAt.get(key) as number) - Date.now(),
      ]);
    },

    get(key: string): Promise<string | null> {
      record("get", key);
      return Promise.resolve(entries.get(key) ?? null);
    },

    scan(
      cursor: string,
      options: { count?: number; match: string }
    ): Promise<[string, string[]]> {
      record("scan", cursor, options);
      const all = [...entries.keys()].toSorted();
      const start = Number(cursor);
      const end = Math.min(
        all.length,
        start + (options.count ?? FAKE_SCAN_COUNT)
      );
      const matcher = globToRegExp(options.match);
      const keys = all.slice(start, end).filter((key) => matcher.test(key));
      return Promise.resolve([end >= all.length ? "0" : String(end), keys]);
    },

    set(
      key: string,
      value: string,
      setOptions?: { ex?: number }
    ): Promise<string> {
      record("set", key, value, setOptions);
      entries.set(key, value);
      expiresAt.delete(key);
      if (setOptions?.ex !== undefined) {
        expiresAt.set(key, Date.now() + setOptions.ex * 1000);
      }
      return Promise.resolve("OK");
    },

    ...overrides,
  };

  return redis;
}

/** Redis `MATCH` semantics, backslash escapes included, as a regular expression. */
function globToRegExp(glob: string): RegExp {
  let pattern = "";
  for (let index = 0; index < glob.length; index += 1) {
    const character = glob[index] as string;
    if (character === "\\") {
      index += 1;
      pattern += escapeLiteral(glob[index] ?? "\\");
    } else if (character === "*") {
      pattern += ".*";
    } else if (character === "?") {
      pattern += ".";
    } else if (character === "[" && glob.includes("]", index)) {
      const end = glob.indexOf("]", index);
      pattern += glob.slice(index, end + 1);
      index = end;
    } else {
      pattern += escapeLiteral(character);
    }
  }
  return new RegExp(`^${pattern}$`);
}

function escapeLiteral(character: string): string {
  return character.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
