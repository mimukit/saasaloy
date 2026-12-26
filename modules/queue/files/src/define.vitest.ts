// Tests for the vendor-blind half of packages/queue: provider selection, job lookup,
// payload validation and the wrapping that keeps one error shape at the boundary.

import { describe, expect, it } from "vitest";
import { defineJob, defineQueue, defineSchedule } from "./define";
import { QueueError } from "./provider";
import type {
  EnqueueOptions,
  Job,
  QueueBatchItem,
  QueueEnv,
  QueueProvider,
  StandardSchema,
} from "./provider";

/** A handler that does nothing; these tests are about the machinery around it. */
function noop(): void {
  // Intentionally empty.
}

/** A provider that records what it was handed instead of sending it anywhere. */
function recorder(name = "memory") {
  const sent: { job: string; payload: unknown; options: EnqueueOptions }[] = [];
  const provider: QueueProvider = {
    enqueue(
      _env: QueueEnv,
      job: Job,
      payload: unknown,
      options: EnqueueOptions
    ) {
      sent.push({ job: job.name, options, payload });
      return Promise.resolve();
    },
    name,
  };
  return { provider, sent };
}

/** A hand-rolled Standard Schema, so the test needs no validation library either. */
const stringMessage: StandardSchema<{ message: string }> = {
  "~standard": {
    validate: (value: unknown) => {
      const ok =
        typeof value === "object" &&
        value !== null &&
        typeof (value as { message?: unknown }).message === "string";
      return ok
        ? { value: value as { message: string } }
        : {
            issues: [
              { message: "message must be a string", path: ["message"] },
            ],
          };
    },
    vendor: "test",
    version: 1,
  },
};

// A schema that fails with an empty `issues` array. Standard Schema marks a failure by
// the presence of `issues`, so this result carries no `value` and must still be rejected.
const silentFailureSchema: StandardSchema<{ message: string }> = {
  "~standard": {
    validate: () => ({ issues: [] }),
    vendor: "test",
    version: 1,
  },
};

// A schema that throws rather than returning issues. Standard Schema does not forbid it,
// so both `enqueue` and `dispatch` have to survive it as a `QueueError`.
const explodingSchema: StandardSchema<{ message: string }> = {
  "~standard": {
    validate: () => {
      throw new Error("schema exploded");
    },
    vendor: "test",
    version: 1,
  },
};

describe("createQueue — provider selection", () => {
  it("selects the provider QUEUE_PROVIDER names", () => {
    const a = recorder("memory");
    const b = recorder("cloudflare");
    const queue = defineQueue({
      jobs: [],
      providers: [a.provider, b.provider],
      schedules: [],
    });

    expect(queue.create({ QUEUE_PROVIDER: "cloudflare" }).provider).toBe(
      "cloudflare"
    );
  });

  it("throws when QUEUE_PROVIDER is unset, rather than falling back to the only one", () => {
    const { provider } = recorder();
    const queue = defineQueue({
      jobs: [],
      providers: [provider],
      schedules: [],
    });

    expect(() => queue.create({})).toThrow(
      /QUEUE_PROVIDER is not set\..*Registered providers: memory\./s
    );
  });

  it("throws when QUEUE_PROVIDER names a provider that is not registered", () => {
    const { provider } = recorder();
    const queue = defineQueue({
      jobs: [],
      providers: [provider],
      schedules: [],
    });

    expect(() => queue.create({ QUEUE_PROVIDER: "upstash" })).toThrow(
      /QUEUE_PROVIDER is "upstash", which is not registered\./
    );
  });

  it("names the install command when nothing is registered at all", () => {
    const queue = defineQueue({ jobs: [], providers: [], schedules: [] });

    expect(() => queue.create({})).toThrow(/saasaloy add queue-memory/);
  });
});

describe("enqueue", () => {
  it("hands a validated payload to the provider", async () => {
    const { provider, sent } = recorder();
    const queue = defineQueue({
      jobs: [
        defineJob<{ message: string }>({
          handler: noop,
          name: "greet",
          schema: stringMessage,
        }),
      ],
      providers: [provider],
      schedules: [],
    });

    await queue
      .create({ QUEUE_PROVIDER: "memory" })
      .enqueue("greet", { message: "hi" }, { delaySeconds: 30 });

    expect(sent).toStrictEqual([
      {
        job: "greet",
        options: { delaySeconds: 30 },
        payload: { message: "hi" },
      },
    ]);
  });

  it("raises unknown_job for a name nothing is registered under", async () => {
    const { provider, sent } = recorder();
    const queue = defineQueue({
      jobs: [],
      providers: [provider],
      schedules: [],
    });

    await expect(() =>
      queue.create({ QUEUE_PROVIDER: "memory" }).enqueue("nope")
    ).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof QueueError &&
          error.code === "unknown_job" &&
          error.retryable === false
      )
    );
    expect(sent).toHaveLength(0);
  });

  it("raises invalid_job before the provider is reached", async () => {
    const { provider, sent } = recorder();
    const queue = defineQueue({
      jobs: [
        defineJob<{ message: string }>({
          handler: noop,
          name: "greet",
          schema: stringMessage,
        }),
      ],
      providers: [provider],
      schedules: [],
    });

    await expect(() =>
      queue
        .create({ QUEUE_PROVIDER: "memory" })
        .enqueue("greet", { message: 42 })
    ).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof QueueError &&
          error.code === "invalid_job" &&
          /message: message must be a string/.test(error.message)
      )
    );
    expect(sent).toHaveLength(0);
  });

  it("raises invalid_job when the schema fails with no issues listed", async () => {
    const { provider, sent } = recorder();
    const queue = defineQueue({
      jobs: [
        defineJob<{ message: string }>({
          handler: noop,
          name: "greet",
          schema: silentFailureSchema,
        }),
      ],
      providers: [provider],
      schedules: [],
    });

    await expect(() =>
      queue
        .create({ QUEUE_PROVIDER: "memory" })
        .enqueue("greet", { message: "hi" })
    ).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof QueueError && error.code === "invalid_job"
      )
    );
    expect(sent).toHaveLength(0);
  });

  it("raises invalid_job when the schema itself throws, keeping the cause", async () => {
    const { provider, sent } = recorder();
    const queue = defineQueue({
      jobs: [
        defineJob<{ message: string }>({
          handler: noop,
          name: "greet",
          schema: explodingSchema,
        }),
      ],
      providers: [provider],
      schedules: [],
    });

    await expect(() =>
      queue
        .create({ QUEUE_PROVIDER: "memory" })
        .enqueue("greet", { message: "hi" })
    ).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof QueueError &&
          error.code === "invalid_job" &&
          error.retryable === false &&
          (error.cause as Error).message === "schema exploded"
      )
    );
    expect(sent).toHaveLength(0);
  });

  it("wraps a raw throw from a provider as provider_error, keeping the cause", async () => {
    const raw = new TypeError("fetch failed");
    const provider: QueueProvider = {
      enqueue: () => Promise.reject(raw),
      name: "memory",
    };
    const queue = defineQueue({
      jobs: [defineJob({ handler: noop, name: "greet" })],
      providers: [provider],
      schedules: [],
    });

    await expect(() =>
      queue.create({ QUEUE_PROVIDER: "memory" }).enqueue("greet")
    ).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof QueueError &&
          error.code === "provider_error" &&
          error.retryable === false &&
          error.cause === raw
      )
    );
  });

  it("re-throws a QueueError a provider raised, untouched", async () => {
    const mapped = new QueueError("rate_limited", "slow down", {
      providerCode: "E_TOO_FAST",
      retryable: true,
    });
    const provider: QueueProvider = {
      enqueue: () => Promise.reject(mapped),
      name: "memory",
    };
    const queue = defineQueue({
      jobs: [defineJob({ handler: noop, name: "greet" })],
      providers: [provider],
      schedules: [],
    });

    await expect(() =>
      queue.create({ QUEUE_PROVIDER: "memory" }).enqueue("greet")
    ).rejects.toThrow(expect.toSatisfy((error: unknown) => error === mapped));
  });
});

describe("enqueueBatch", () => {
  const jobs = [
    defineJob<{ message: string }>({
      handler: noop,
      name: "greet",
      schema: stringMessage,
    }),
    defineJob({ handler: noop, name: "plain" }),
  ];

  function clientFor(provider: QueueProvider) {
    return defineQueue({ jobs, providers: [provider], schedules: [] }).create({
      QUEUE_PROVIDER: "memory",
    });
  }

  /** The error of a batch that must fail. */
  async function failureOf(batch: Promise<void>): Promise<QueueError> {
    try {
      await batch;
    } catch (error) {
      expect.assert(error instanceof QueueError);

      return error;
    }
    return expect.unreachable("the batch did not fail");
  }

  /** A provider with a batch call of its own, which `enqueue` must not replace. */
  function batchRecorder(run: () => Promise<void> = () => Promise.resolve()) {
    const calls: { env: QueueEnv; items: readonly QueueBatchItem[] }[] = [];
    const provider: QueueProvider = {
      enqueue: () => Promise.reject(new Error("enqueue was called")),
      enqueueBatch(env, items) {
        calls.push({ env, items });
        return run();
      },
      name: "memory",
    };
    return { calls, provider };
  }

  it("hands the provider one call with looked-up jobs and each item's options", async () => {
    const { calls, provider } = batchRecorder();

    await clientFor(provider).enqueueBatch([
      {
        job: "greet",
        options: { delaySeconds: 30 },
        payload: { message: "a" },
      },
      { job: "plain" },
    ]);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.env).toStrictEqual({ QUEUE_PROVIDER: "memory" });
    expect(calls[0]?.items).toStrictEqual([
      {
        job: jobs[0],
        options: { delaySeconds: 30 },
        payload: { message: "a" },
      },
      { job: jobs[1], options: {}, payload: undefined },
    ]);
  });

  it("loops enqueue in order for a provider with no enqueueBatch", async () => {
    const { provider, sent } = recorder();

    expect(provider.enqueueBatch).toBeUndefined();

    await clientFor(provider).enqueueBatch([
      { job: "greet", options: { delaySeconds: 5 }, payload: { message: "a" } },
      { job: "plain", payload: 2 },
    ]);

    expect(sent).toStrictEqual([
      { job: "greet", options: { delaySeconds: 5 }, payload: { message: "a" } },
      { job: "plain", options: {}, payload: 2 },
    ]);
  });

  it("does nothing for an empty list", async () => {
    const { calls, provider } = batchRecorder();
    await clientFor(provider).enqueueBatch([]);

    expect(calls).toHaveLength(0);
  });

  it("sends nothing when any item is invalid, and names the item", async () => {
    const { provider, sent } = recorder();
    const good = { job: "greet", payload: { message: "a" } };

    const invalid = await failureOf(
      clientFor(provider).enqueueBatch([
        good,
        good,
        { job: "greet", payload: { message: 42 } },
      ])
    );

    expect(invalid.code).toBe("invalid_job");
    expect(invalid.retryable).toBeFalsy();
    expect(invalid.message).toMatch(/Batch item 2: .*message must be a string/);
    expect(invalid.unsent).toStrictEqual([0, 1, 2]);

    const unknown = await failureOf(
      clientFor(provider).enqueueBatch([good, { job: "nope" }])
    );

    expect(unknown.code).toBe("unknown_job");
    expect(unknown.message).toMatch(/Batch item 1: No job named "nope"/);
    expect(unknown.unsent).toStrictEqual([0, 1]);

    expect(sent).toHaveLength(0);
  });

  it("lists the unsent items when the loop fails part way", async () => {
    const accepted: unknown[] = [];
    const provider: QueueProvider = {
      enqueue(_env, _job, payload) {
        if (payload === 2) {
          return Promise.reject(
            new QueueError("rate_limited", "slow down", {
              providerCode: "E_TOO_FAST",
              retryable: true,
            })
          );
        }
        accepted.push(payload);
        return Promise.resolve();
      },
      name: "memory",
    };

    const error = await failureOf(
      clientFor(provider).enqueueBatch(
        [0, 1, 2, 3].map((payload) => ({ job: "plain", payload }))
      )
    );

    expect(accepted).toStrictEqual([0, 1]);
    expect(error.unsent).toStrictEqual([2, 3]);
    expect(error.code).toBe("rate_limited");
    expect(error.retryable).toBeTruthy();
    expect(error.providerCode).toBe("E_TOO_FAST");
    expect(error.message).toMatch(/2 of 4 batch items were confirmed/);
  });

  it("keeps the provider's own error, and never guesses what was sent", async () => {
    const own = new QueueError("rate_limited", "full", { unsent: [1] });
    const known = batchRecorder(() => Promise.reject(own));

    await expect(
      failureOf(clientFor(known.provider).enqueueBatch([{ job: "plain" }]))
    ).resolves.toBe(own);

    const raw = new TypeError("fetch failed");
    const unknown = batchRecorder(() => Promise.reject(raw));
    const error = await failureOf(
      clientFor(unknown.provider).enqueueBatch([{ job: "plain" }])
    );

    expect(error.code).toBe("provider_error");
    expect(error.cause).toBe(raw);
    expect(error.unsent).toBeUndefined();
  });
});

describe("dispatch", () => {
  it("runs the registered handler with the payload and a context", async () => {
    const seen: { payload: unknown; attempt: number; steps: string[] }[] = [];
    const queue = defineQueue({
      jobs: [
        defineJob<{ message: string }>({
          handler: async (payload, ctx) => {
            const steps: string[] = [];
            await ctx.step("one", () => {
              steps.push("one");
            });
            await ctx.sleep(60);
            seen.push({ attempt: ctx.attempt, payload, steps });
          },
          name: "greet",
        }),
      ],
      providers: [],
      schedules: [],
    });

    await queue.dispatch("greet", { message: "hi" }, { attempt: 2 });

    expect(seen).toStrictEqual([
      { attempt: 2, payload: { message: "hi" }, steps: ["one"] },
    ]);
  });

  it("defaults the context when a provider supplies none", async () => {
    let attempt = -1;
    const queue = defineQueue({
      jobs: [
        defineJob({
          handler: (_payload, ctx) => {
            attempt = ctx.attempt;
          },
          name: "greet",
        }),
      ],
      providers: [],
      schedules: [],
    });

    await queue.dispatch("greet", {});

    expect(attempt).toBe(0);
  });

  it("raises unknown_job for a message naming a job that is gone", async () => {
    const queue = defineQueue({ jobs: [], providers: [], schedules: [] });

    await expect(() => queue.dispatch("removed", {})).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof QueueError && error.code === "unknown_job"
      )
    );
  });

  it("re-validates the payload on delivery", async () => {
    const queue = defineQueue({
      jobs: [
        defineJob<{ message: string }>({
          handler: noop,
          name: "greet",
          schema: stringMessage,
        }),
      ],
      providers: [],
      schedules: [],
    });

    await expect(() =>
      queue.dispatch("greet", { message: 42 })
    ).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof QueueError && error.code === "invalid_job"
      )
    );
  });

  it("raises invalid_job on delivery when the schema itself throws", async () => {
    const queue = defineQueue({
      jobs: [
        defineJob<{ message: string }>({
          handler: noop,
          name: "greet",
          schema: explodingSchema,
        }),
      ],
      providers: [],
      schedules: [],
    });

    await expect(() =>
      queue.dispatch("greet", { message: "hi" })
    ).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof QueueError &&
          error.code === "invalid_job" &&
          error.retryable === false
      )
    );
  });

  it("wraps a raw throw from a handler as provider_error", async () => {
    const raw = new Error("boom");
    const queue = defineQueue({
      jobs: [
        defineJob({
          handler: () => {
            throw raw;
          },
          name: "greet",
        }),
      ],
      providers: [],
      schedules: [],
    });

    await expect(() => queue.dispatch("greet", {})).rejects.toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof QueueError &&
          error.code === "provider_error" &&
          error.retryable === false &&
          error.cause === raw
      )
    );
  });
});

describe("schedules", () => {
  it("rejects a malformed cron expression at definition", () => {
    expect(() =>
      defineSchedule({ cron: "nope", job: "greet", name: "daily" })
    ).toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof QueueError && error.code === "invalid_job"
      )
    );
  });

  it("returns only the schedules due at the tick", () => {
    const queue = defineQueue({
      jobs: [],
      providers: [],
      schedules: [
        defineSchedule({ cron: "0 2 * * *", job: "nightly", name: "nightly" }),
        defineSchedule({ cron: "*/5 * * * *", job: "poll", name: "poll" }),
      ],
    });

    const due = queue.dueSchedules(new Date(Date.UTC(2026, 8, 8, 2, 0)));

    expect(due.map((schedule) => schedule.name)).toStrictEqual([
      "nightly",
      "poll",
    ]);
    expect(
      queue
        .dueSchedules(new Date(Date.UTC(2026, 8, 8, 2, 1)))
        .map((schedule) => schedule.name)
    ).toStrictEqual([]);
  });
});
