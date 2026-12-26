// The planted faults of the `queue` contract suite. See `prove.ts`.

import { vi } from "vitest";
import { memory as memoryQueue } from "../../../../modules/queue-memory/files/memory.ts";
import type { MemoryQueue } from "../../../../modules/queue-memory/files/memory.ts";
import { QueueError } from "../../../../modules/queue/files/src/provider.ts";
import type { QueueProvider } from "../../../../modules/queue/files/src/provider.ts";
import { queueContract } from "../../../../modules/queue/files/src/testing/contract.ts";
import type { QueueContractOptions } from "../../../../modules/queue/files/src/testing/contract.ts";
import { prove } from "./prove.ts";

// The memory queue holds a job at once, so a lost one need not cost the suite's 15 seconds.
const { waitFor } = vi;
vi.spyOn(vi, "waitFor").mockImplementation((check, options) =>
  waitFor(check, { ...(options as object), timeout: 500 })
);

/** The memory queue, behind a key it needs and a failure it can be told to have. */
function keyed(change: Partial<QueueProvider> = {}, failure?: Error) {
  const inner = memoryQueue();
  const guard = (env: { TOKEN?: unknown }) => {
    if (env.TOKEN === undefined) {
      throw new QueueError("provider_error", "TOKEN is not set");
    }
    if (failure !== undefined) {
      throw new QueueError("rate_limited", failure.message, {
        cause: failure,
        providerCode: "FULL",
        retryable: true,
      });
    }
  };
  return {
    ...inner,
    async enqueue(...args: Parameters<QueueProvider["enqueue"]>) {
      guard(args[0]);
      await inner.enqueue(...args);
    },
    ...change,
  } as MemoryQueue;
}
const optionsWith = (
  failing: (answer: Error) => QueueProvider
): QueueContractOptions<MemoryQueue> => ({
  env: () => ({ TOKEN: "test" }),
  failures: {
    recorded: [
      {
        answer: new Error("the backlog is full"),
        code: "rate_limited",
        name: "a full backlog",
        providerCode: "FULL",
        retryable: true,
      },
    ],
    subject: (answer) => ({
      env: { TOKEN: "test" },
      provider: failing(answer),
    }),
  },
  received: (provider) => provider.ran,
});
const options = optionsWith((answer) => keyed({}, answer));
const plant = (make: (inner: MemoryQueue) => Partial<QueueProvider>) => () =>
  queueContract(
    "fault",
    () => {
      const inner = keyed();
      return { ...inner, ...make(inner) } as MemoryQueue;
    },
    options
  );

prove("queue", () => queueContract("good", () => keyed(), options), [
  ["declares a name", plant(() => ({ name: "" }))],
  [
    "accepts a job, a delayed job and a batch",
    plant((inner) => ({
      enqueue: (env, job, payload, given) =>
        given.delaySeconds === undefined
          ? inner.enqueue(env, job, payload, given)
          : Promise.reject(new QueueError("provider_error", "no delays")),
    })),
  ],
  [
    "is the job's name and the whole payload",
    plant((inner) => ({
      enqueue: (env, job, payload, given) => {
        const { run } = payload as { run: string };
        return inner.enqueue(env, job, { run }, given);
      },
    })),
  ],
  [
    "holds a delayed job too",
    plant((inner) => ({
      enqueue: async (env, job, payload, given) => {
        if (given.delaySeconds === undefined) {
          await inner.enqueue(env, job, payload, given);
        }
      },
    })),
  ],
  [
    "holds every item of a long batch once",
    plant((inner) => ({
      enqueueBatch: async (env, items) => {
        for (const { job, options: given, payload } of items.slice(0, 100)) {
          await inner.enqueue(env, job, payload, given);
        }
      },
    })),
  ],
  [
    "refuses the job and does not call it retryable",
    plant(() => {
      const inner = memoryQueue();
      return { enqueue: inner.enqueue };
    }),
  ],
  [
    "maps a full backlog to rate_limited",
    () =>
      queueContract(
        "fault",
        () => keyed(),
        optionsWith((answer) =>
          keyed(
            {
              enqueueBatch: () =>
                Promise.reject(
                  new QueueError("rate_limited", "full", {
                    cause: answer,
                    providerCode: "FULL",
                    retryable: true,
                  })
                ),
            },
            answer
          )
        )
      ),
  ],
]);
