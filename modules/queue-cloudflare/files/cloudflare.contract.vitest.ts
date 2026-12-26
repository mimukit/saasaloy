import { openBindings } from "@repo/workers-testing";
import type { Bindings } from "@repo/workers-testing";
import { afterAll, beforeAll, describe, vi } from "vitest";
import { queueContract } from "../testing/contract";
import type { ReceivedJob } from "../testing/contract";
import { cloudflare } from "./cloudflare";

// The provider imports the barrel, whose job table can import anything in the project.
vi.mock(import("../jobs.generated"), () => ({ queueJobs: [] }));
vi.mock(import("../providers.generated"), () => ({ queueProviders: [] }));
vi.mock(import("../schedules.generated"), () => ({ queueSchedules: [] }));

/** An error as the binding throws it: an `Error` with a `code`. */
function thrown(code: string): Error {
  return Object.assign(new Error(`Queue send failed: ${code}`), { code });
}

describe("the cloudflare queue provider", () => {
  let bindings: Bindings;

  beforeAll(async () => {
    bindings = await openBindings({
      queues: {
        consumers: [
          { max_batch_size: 100, max_batch_timeout: 0, queue: "contract" },
        ],
        producers: [{ binding: "JOBS", queue: "contract" }],
      },
    });
  }, 60_000);

  afterAll(async () => {
    await bindings?.close();
  });

  queueContract("cloudflare", () => cloudflare(), {
    env: () => ({ JOBS: bindings.env.JOBS }),
    failures: {
      recorded: [
        {
          answer: thrown("QUEUE_MESSAGE_TOO_LARGE"),
          code: "too_large",
          name: "a message over 128 KB",
          providerCode: "QUEUE_MESSAGE_TOO_LARGE",
          retryable: false,
        },
        {
          answer: thrown("QUEUE_FULL"),
          code: "rate_limited",
          name: "a full backlog",
          providerCode: "QUEUE_FULL",
          retryable: true,
        },
        {
          answer: new TypeError("something odd"),
          code: "provider_error",
          name: "a failure with no code",
          retryable: false,
        },
      ],
      subject: (answer) => {
        const fail = () => Promise.reject(answer);
        return {
          env: { JOBS: { send: fail, sendBatch: fail } },
          provider: cloudflare(),
        };
      },
    },
    received: async () => (await bindings.consumed()) as ReceivedJob[],
  });
});
