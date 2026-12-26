import { liveEnv } from "@repo/workers-testing";
import { afterEach, beforeEach, describe, vi } from "vitest";
import { kvContract } from "../testing/contract";
import type { KvVendorFailure } from "../testing/contract";
import { upstash } from "./upstash";
import { fake } from "./upstash.fake";

function reply(
  code: KvVendorFailure["code"],
  providerCode: string,
  message: string,
  retryable: boolean
): KvVendorFailure {
  return {
    code,
    answer: new Error(message),
    name: message,
    providerCode,
    retryable,
  };
}

function transport(error: Error, providerCode?: string): KvVendorFailure {
  return {
    answer: error,
    code: "provider_error",
    name: `${error.name}: ${error.message}`,
    ...(providerCode === undefined ? {} : { providerCode }),
    retryable: true,
  };
}

function named(name: string, message: string): Error {
  return Object.assign(new Error(message), { name });
}

const REQUEST = "Upstash Redis request failed:";

const RECORDED: KvVendorFailure[] = [
  reply("provider_error", "401", `${REQUEST} 401 Unauthorized`, false),
  reply("provider_error", "403", `${REQUEST} 403 Forbidden`, false),
  reply(
    "rate_limited",
    "429",
    `${REQUEST} 429 max daily request limit exceeded`,
    true
  ),
  reply("too_large", "413", `${REQUEST} 413 Payload Too Large`, false),
  reply(
    "too_large",
    "ERR",
    "ERR max request size exceeded, limit is 10485760 bytes",
    false
  ),
  reply("provider_error", "500", `${REQUEST} 500 Internal Server Error`, true),
  reply("provider_error", "503", `${REQUEST} 503 Service Unavailable`, true),
  reply(
    "provider_error",
    "WRONGTYPE",
    "WRONGTYPE Operation against a key holding the wrong kind of value",
    false
  ),
  transport(
    Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("getaddrinfo ENOTFOUND x.upstash.io"), {
        code: "ENOTFOUND",
      }),
    }),
    "ENOTFOUND"
  ),
  transport(new TypeError("fetch failed"), "TypeError"),
  transport(named("TimeoutError", "The operation timed out."), "TimeoutError"),
  transport(named("AbortError", "This operation was aborted"), "AbortError"),
  transport(new Error("socket hang up")),
  {
    answer: new Error("unexpected reply shape"),
    code: "provider_error",
    name: "a failure nobody has recorded",
    retryable: false,
  },
  transport(new Error("internal error; reference = cq2s681jn930r5ntghpjcfu3")),
];

/** One client for each env the suite opens, because the client is where the keys live. */
function provider() {
  return upstash({ client: fake() });
}

describe("the upstash kv provider", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  kvContract("upstash", provider, {
    http: {
      // The SDK sends commands of one tick together, and reads one answer for each.
      absent: ({ url }) => ({
        body: url.endsWith("/pipeline") ? [{ result: null }] : { result: null },
      }),
      env: {
        KV_KEY_PREFIX: "contract:",
        UPSTASH_REDIS_REST_TOKEN: "test",
        UPSTASH_REDIS_REST_URL: "https://contract.upstash.io",
      },
      worker: {
        make: (exports: { upstash: typeof upstash }) => exports.upstash(),
        module: new URL("upstash.ts", import.meta.url),
      },
    },
    advance: (seconds) => {
      vi.setSystemTime(Date.now() + seconds * 1000);
    },
    failures: {
      recorded: RECORDED,
      subject: (answer) => {
        const fail = async () => {
          throw answer;
        };
        return {
          provider: upstash({
            client: { del: fail, eval: fail, get: fail, scan: fail, set: fail },
          }),
        };
      },
    },
  });
});

// The same cases on a real database, only when the shell that runs the tests names one. Each
// case writes under a key of its own.
const live = liveEnv("UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN");

describe.runIf(live !== undefined)("the upstash kv provider, live", () => {
  kvContract("upstash", () => upstash(), { env: () => ({ ...live }) });
});
