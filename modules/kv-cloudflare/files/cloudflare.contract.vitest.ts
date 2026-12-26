import { afterEach, beforeEach, describe, vi } from "vitest";
import { CONTRACT_POLICIES, kvContract } from "../testing/contract";
import { cloudflare } from "./cloudflare";
import { envFake, failingEnv } from "./cloudflare.fake";

describe("the cloudflare kv provider", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  kvContract("cloudflare", () => cloudflare(), {
    advance: (seconds) => {
      vi.setSystemTime(Date.now() + seconds * 1000);
    },
    env: () => envFake(CONTRACT_POLICIES),
    failures: {
      recorded: [
        {
          code: "rate_limited",
          answer: new Error("KV PUT failed: 429 Too Many Requests"),
          name: "429 over the write limit",
          providerCode: "429",
          retryable: true,
        },
        {
          code: "too_large",
          answer: new Error(
            "KV PUT failed: 413 Value length of 26214401 exceeds limit of 26214400."
          ),
          name: "413 over the value limit",
          providerCode: "413",
          retryable: false,
        },
        {
          code: "provider_error",
          answer: new Error("KV GET failed: 503 Service Unavailable"),
          name: "503 from the platform",
          providerCode: "503",
          retryable: true,
        },
        {
          code: "provider_error",
          answer: new Error("KV GET failed: 400 Invalid key_count_limit of 0."),
          name: "400 on a bad argument",
          providerCode: "400",
          retryable: false,
        },
        {
          answer: new Error("something odd"),
          code: "provider_error",
          name: "a failure nobody has recorded",
          retryable: false,
        },
      ],
      subject: (answer) => ({
        env: failingEnv(CONTRACT_POLICIES, answer),
        provider: cloudflare(),
      }),
    },
  });
});
