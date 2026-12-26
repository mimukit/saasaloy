// Tests for the Cloudflare provider: the producer's option passing and error mapping, the
// consumer's ack / retry / dead-letter split, and the cron tick.
//
// The bindings are stubs, because the real ones exist only inside workerd. What is *not*
// stubbed is the capability core, so a message goes through the same job lookup,
// validation and error normalization a deployed Worker uses.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cloudflare, cloudflareQueueHandlers } from "./cloudflare";
import { defineJob, defineSchedule, queue } from "../index";
import { QueueError } from "../provider";

// The barrel reads the project's own jobs, schedules and providers, which can import
// anything. These tests register their own.
vi.mock(import("../jobs.generated"), () => ({ queueJobs: [] }));
vi.mock(import("../providers.generated"), () => ({ queueProviders: [] }));
vi.mock(import("../schedules.generated"), () => ({ queueSchedules: [] }));

/** A `Queue` binding that records instead of sending, or throws what it was given. */
function stubQueue(failWith?: unknown) {
  const sent: { body: unknown; options: unknown }[] = [];
  return {
    sent,
    send(body: unknown, options?: unknown) {
      if (failWith !== undefined) {
        return Promise.reject(failWith);
      }
      sent.push({ body, options });
      return Promise.resolve();
    },
  };
}

/** A `Message` that records how it was settled. */
function stubMessage(body: unknown, attempts = 1) {
  const settled: { acked: number; retries: unknown[] } = {
    acked: 0,
    retries: [],
  };
  return {
    ack() {
      settled.acked += 1;
    },
    attempts,
    body,
    id: "msg-1",
    retry(options?: unknown) {
      settled.retries.push(options);
    },
    settled,
    timestamp: new Date(0),
  };
}

/**
 * A `MessageBatch` from the main queue unless the test names another. The repo reads the
 * provider unrendered, so the names hold the token that `saasaloy add` replaces.
 */
function stubBatch(
  messages: ReturnType<typeof stubMessage>[],
  queueName = "{{PROJECT_NAME}}-jobs"
) {
  return { messages, queue: queueName } as never;
}

/** Register a job on the live table for one test, and take it back out afterwards. */
function withJob(name: string, handler: () => void | Promise<void>): void {
  queue.jobs.push(defineJob({ handler, name }));
}

let warnings: string[] = [];
let errors: string[] = [];
const realWarn = console.warn;
const realError = console.error;

beforeEach(() => {
  warnings = [];
  errors = [];
  // What `saasaloy add queue-cloudflare`'s `queue.providers` row puts into the barrel.
  // The repo copy of `packages/queue` ships the array empty, so a test registers it.
  queue.providers.push(cloudflare());
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
  };
  console.error = (...args: unknown[]) => {
    errors.push(args.map(String).join(" "));
  };
});

afterEach(() => {
  console.warn = realWarn;
  console.error = realError;
  // The tables are the module singleton; leave them as they were found — one job
  // (`example`), no schedules, no providers.
  queue.jobs.length = 1;
  queue.providers.length = 0;
  queue.schedules.length = 0;
});

describe("cloudflare() — the producer", () => {
  it("sends the job name and payload, and honours delaySeconds", async () => {
    const JOBS = stubQueue();
    const client = queue.create({ JOBS, QUEUE_PROVIDER: "cloudflare" });

    await client.enqueue("example", { message: "hi" }, { delaySeconds: 45 });

    expect(JOBS.sent).toStrictEqual([
      {
        body: { job: "example", payload: { message: "hi" } },
        options: { delaySeconds: 45 },
      },
    ]);
  });

  it("passes no options at all when no delay was asked for", async () => {
    const JOBS = stubQueue();
    const client = queue.create({ JOBS, QUEUE_PROVIDER: "cloudflare" });

    await client.enqueue("example", { message: "hi" });

    expect(JOBS.sent[0]?.options).toBeUndefined();
  });

  it("rejects a durable job and names the follow-up issue", async () => {
    const JOBS = stubQueue();
    const durable = defineJob({ durable: true, handler: () => {}, name: "d" });

    await expect(() =>
      cloudflare().enqueue({ JOBS }, durable, {}, {})
    ).rejects.toThrow(
      expect.toSatisfy((error: unknown) => {
        expect.assert(error instanceof QueueError);
        expect(error.code).toBe("provider_error");
        expect(error.retryable).toBe(false);
        expect(error.message).toMatch(/#131/);

        return true;
      })
    );
    expect(JOBS.sent).toStrictEqual([]);
  });

  it("explains a missing binding instead of throwing a TypeError", async () => {
    await expect(() =>
      cloudflare().enqueue(
        {},
        defineJob({ handler: () => {}, name: "x" }),
        {},
        {}
      )
    ).rejects.toThrow(
      expect.toSatisfy((error: unknown) => {
        expect.assert(error instanceof QueueError);
        expect(error.message).toMatch(/No `JOBS` Queues binding/);

        return true;
      })
    );
  });

  it("maps a Queues error onto a core code and keeps the raw one", async () => {
    const JOBS = stubQueue(
      Object.assign(new Error("too big"), { code: "QUEUE_MESSAGE_TOO_LARGE" })
    );

    await expect(() =>
      cloudflare().enqueue(
        { JOBS },
        defineJob({ handler: () => {}, name: "x" }),
        {},
        {}
      )
    ).rejects.toThrow(
      expect.toSatisfy((error: unknown) => {
        expect.assert(error instanceof QueueError);
        expect(error.code).toBe("too_large");
        expect(error.providerCode).toBe("QUEUE_MESSAGE_TOO_LARGE");
        expect(error.retryable).toBe(false);

        return true;
      })
    );
  });

  it("treats a full queue as retryable and an unknown code as not", async () => {
    const full = stubQueue(
      Object.assign(new Error("backlog"), { code: "QUEUE_FULL" })
    );
    const job = defineJob({ handler: () => {}, name: "x" });

    await expect(() =>
      cloudflare().enqueue({ JOBS: full }, job, {}, {})
    ).rejects.toThrow(
      expect.toSatisfy((error: unknown) => {
        expect.assert(error instanceof QueueError);
        expect(error.code).toBe("rate_limited");
        expect(error.retryable).toBe(true);

        return true;
      })
    );

    const odd = stubQueue(
      Object.assign(new Error("who knows"), { code: "E_SOMETHING_NEW" })
    );

    await expect(() =>
      cloudflare().enqueue({ JOBS: odd }, job, {}, {})
    ).rejects.toThrow(
      expect.toSatisfy((error: unknown) => {
        expect.assert(error instanceof QueueError);
        expect(error.code).toBe("provider_error");
        expect(error.providerCode).toBe("E_SOMETHING_NEW");
        expect(error.retryable).toBe(false);

        return true;
      })
    );
  });
});

interface SentMessage {
  body: { job: string; payload: unknown };
  delaySeconds?: number;
}

/** A `Queue` binding that records its batches, and fails on the call given. */
function stubBatchQueue(failOnCall?: number) {
  const batches: SentMessage[][] = [];
  let calls = 0;
  return {
    batches,
    send: () => Promise.reject(new Error("send was called")),
    sendBatch(messages: Iterable<SentMessage>) {
      calls += 1;
      if (calls === failOnCall) {
        return Promise.reject(
          Object.assign(new Error("backlog"), { code: "QUEUE_FULL" })
        );
      }
      batches.push([...messages]);
      return Promise.resolve();
    },
  };
}

/** `count` items of the `example` job, each with a message of `size` characters. */
function exampleItems(count: number, size = 1) {
  return Array.from({ length: count }, (_, index) => ({
    job: "example",
    payload: { message: String(index % 10).repeat(size) },
  }));
}

describe("cloudflare() — the batch producer", () => {
  function clientFor(JOBS: unknown) {
    return queue.create({ JOBS, QUEUE_PROVIDER: "cloudflare" });
  }

  async function failureOf(batch: Promise<void>): Promise<QueueError> {
    try {
      await batch;
    } catch (error) {
      expect.assert(error instanceof QueueError);

      return error;
    }
    return expect.unreachable("the batch did not fail");
  }

  it("sends one sendBatch call and gives a delay to its own message only", async () => {
    const JOBS = stubBatchQueue();
    await clientFor(JOBS).enqueueBatch([
      { job: "example", payload: { message: "a" } },
      {
        job: "example",
        options: { delaySeconds: 0 },
        payload: { message: "b" },
      },
      {
        job: "example",
        options: { delaySeconds: 45 },
        payload: { message: "c" },
      },
    ]);

    expect(JOBS.batches).toStrictEqual([
      [
        { body: { job: "example", payload: { message: "a" } } },
        {
          body: { job: "example", payload: { message: "b" } },
          delaySeconds: 0,
        },
        {
          body: { job: "example", payload: { message: "c" } },
          delaySeconds: 45,
        },
      ],
    ]);
  });

  it("splits at 100 messages and keeps the order", async () => {
    const JOBS = stubBatchQueue();
    const items = exampleItems(250);
    await clientFor(JOBS).enqueueBatch(items);

    expect(JOBS.batches.map((batch) => batch.length)).toStrictEqual([
      100, 100, 50,
    ]);
    expect(JOBS.batches.flat().map(({ body }) => body)).toStrictEqual(items);
  });

  it("splits at 256 KB, and counts UTF-8 bytes and metadata", async () => {
    const JOBS = stubBatchQueue();
    // "é" is 2 bytes in UTF-8, so each body is just over 85 KB: two fit, three do not.
    const payload = { message: "é".repeat(42_650) };
    await clientFor(JOBS).enqueueBatch(
      Array.from({ length: 5 }, () => ({ job: "example", payload }))
    );

    expect(JOBS.batches.map((batch) => batch.length)).toStrictEqual([2, 2, 1]);
  });

  it("refuses a message over 128 KB before the first call", async () => {
    const JOBS = stubBatchQueue();
    const error = await failureOf(
      clientFor(JOBS).enqueueBatch([
        ...exampleItems(150),
        ...exampleItems(1, 128_000),
      ])
    );

    expect(error.code).toBe("too_large");
    expect(error.retryable).toBe(false);
    expect(error.message).toMatch(/Batch item 150 .*128000 bytes a message/);
    expect(error.unsent?.length).toBe(151);
    expect(JOBS.batches).toStrictEqual([]);
  });

  it("stops at a failed chunk and lists only the items that were not sent", async () => {
    const JOBS = stubBatchQueue(2);
    const items = exampleItems(250);
    const error = await failureOf(clientFor(JOBS).enqueueBatch(items));

    expect(JOBS.batches).toHaveLength(1);
    expect(error.code).toBe("rate_limited");
    expect(error.retryable).toBe(true);
    expect(error.providerCode).toBe("QUEUE_FULL");
    expect(error.message).toMatch(/100 of 250 batch items were confirmed/);
    expect(error.unsent).toStrictEqual(
      Array.from({ length: 150 }, (_, index) => index + 100)
    );

    // The documented retry: send the unsent items, and each item arrives once.
    await clientFor(JOBS).enqueueBatch(
      items.filter((_, index) => error.unsent?.includes(index))
    );

    expect(JOBS.batches.flat().map(({ body }) => body)).toStrictEqual(items);
  });

  it("refuses a durable job and a missing binding with nothing sent", async () => {
    const JOBS = stubBatchQueue();
    queue.jobs.push(
      defineJob({ durable: true, handler: () => {}, name: "long" })
    );
    const durable = await failureOf(
      clientFor(JOBS).enqueueBatch([...exampleItems(150), { job: "long" }])
    );

    expect(durable.message).toMatch(/#131/);
    expect(durable.unsent?.length).toBe(151);
    expect(JOBS.batches).toStrictEqual([]);

    const unbound = await failureOf(
      clientFor(undefined).enqueueBatch(exampleItems(2))
    );

    expect(unbound.message).toMatch(/No `JOBS` Queues binding/);
    expect(unbound.unsent).toStrictEqual([0, 1]);
  });

  it("sends to the binding of an env that a project derived from its own", async () => {
    const JOBS = stubBatchQueue();
    const JOBS_OTP = stubBatchQueue();
    const env = Object.create(
      { JOBS, JOBS_OTP, QUEUE_PROVIDER: "cloudflare" },
      { JOBS: { enumerable: true, value: JOBS_OTP } }
    );
    await queue.create(env).enqueueBatch(exampleItems(2));

    expect(JOBS.batches).toHaveLength(0);
    expect(JOBS_OTP.batches[0]?.length).toBe(2);
  });
});

describe("cloudflareQueueHandlers() — the consumer", () => {
  const ctx = {} as never;

  it("warns and settles nothing when QUEUE_PROVIDER is not cloudflare", async () => {
    const message = stubMessage({ job: "example", payload: { message: "x" } });

    await cloudflareQueueHandlers().queue(
      stubBatch([message]),
      { QUEUE_PROVIDER: "memory" },
      ctx
    );

    expect(message.settled.acked).toBe(0);
    expect(message.settled.retries).toStrictEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0] ?? "").toMatch(/QUEUE_PROVIDER is "memory"/);
  });

  it("warns when QUEUE_PROVIDER is unset", async () => {
    await cloudflareQueueHandlers().queue(stubBatch([]), {}, ctx);

    expect(warnings[0] ?? "").toMatch(/QUEUE_PROVIDER is unset/);
  });

  it("dispatches through the core and acks on success", async () => {
    const ran: number[] = [];
    withJob("ok", () => {
      ran.push(1);
    });
    const message = stubMessage({ job: "ok", payload: undefined }, 2);

    await cloudflareQueueHandlers().queue(
      stubBatch([message]),
      { QUEUE_PROVIDER: "cloudflare" },
      ctx
    );

    expect(ran).toStrictEqual([1]);
    expect(message.settled.acked).toBe(1);
    expect(message.settled.retries).toStrictEqual([]);
  });

  it("retries a retryable failure with 30, 60 then 120 seconds", async () => {
    withJob("flaky", () => {
      throw new QueueError("rate_limited", "later", { retryable: true });
    });

    const delays: unknown[] = [];
    for (const attempts of [1, 2, 3]) {
      const message = stubMessage({ job: "flaky" }, attempts);
      await cloudflareQueueHandlers().queue(
        stubBatch([message]),
        { QUEUE_PROVIDER: "cloudflare" },
        ctx
      );

      expect(message.settled.acked).toBe(0);

      delays.push(message.settled.retries[0]);
    }

    expect(delays).toStrictEqual([
      { delaySeconds: 30 },
      { delaySeconds: 60 },
      { delaySeconds: 120 },
    ]);
  });

  it("acks a non-retryable failure and sends it to JOBS_DLQ", async () => {
    withJob("doomed", () => {
      throw new QueueError("invalid_job", "bad shape");
    });
    const JOBS_DLQ = stubQueue();
    const message = stubMessage({ job: "doomed", payload: { a: 1 } });

    await cloudflareQueueHandlers().queue(
      stubBatch([message]),
      { JOBS_DLQ, QUEUE_PROVIDER: "cloudflare" },
      ctx
    );

    expect(message.settled.acked).toBe(1);
    expect(message.settled.retries).toStrictEqual([]);
    expect(JOBS_DLQ.sent).toHaveLength(1);

    const body = JOBS_DLQ.sent[0]?.body as {
      body: unknown;
      failure: { code: string; message: string };
      messageId: string;
    };

    expect(body.body).toStrictEqual({ job: "doomed", payload: { a: 1 } });
    expect(body.failure.code).toBe("invalid_job");
    expect(body.messageId).toBe("msg-1");
  });

  it("dead-letters a message that names no job", async () => {
    const JOBS_DLQ = stubQueue();
    const message = stubMessage({ nope: true });

    await cloudflareQueueHandlers().queue(
      stubBatch([message]),
      { JOBS_DLQ, QUEUE_PROVIDER: "cloudflare" },
      ctx
    );

    expect(message.settled.acked).toBe(1);
    expect(JOBS_DLQ.sent).toHaveLength(1);
  });

  it("retries rather than dropping when the DLQ is unreachable", async () => {
    withJob("doomed2", () => {
      throw new QueueError("invalid_job", "bad shape");
    });
    const message = stubMessage({ job: "doomed2" });

    await cloudflareQueueHandlers().queue(
      stubBatch([message]),
      { QUEUE_PROVIDER: "cloudflare" },
      ctx
    );

    expect(message.settled.acked).toBe(0);
    expect(message.settled.retries).toStrictEqual([undefined]);
    expect(errors[0] ?? "").toMatch(/no `JOBS_DLQ` binding/);
  });

  it("settles every message in a batch", async () => {
    withJob("fine", () => {});
    const first = stubMessage({ job: "fine" });
    const second = stubMessage({ job: "fine" });

    await cloudflareQueueHandlers().queue(
      stubBatch([first, second]),
      { QUEUE_PROVIDER: "cloudflare" },
      ctx
    );

    expect(first.settled.acked).toBe(1);
    expect(second.settled.acked).toBe(1);
  });

  // Cloudflare calls the one `queue` export for every queue the Worker consumes, so a
  // project that reads its dead-letter queue in the same Worker lands here too (#420).
  it("leaves a message it dead-lettered itself to the dead-letter consumer", async () => {
    const JOBS_DLQ = stubQueue();
    const message = stubMessage({
      body: { job: "doomed", payload: {} },
      failedAt: "2026-01-01T00:00:00.000Z",
      failure: { code: "invalid_job", message: "bad shape" },
      messageId: "msg-0",
    });

    await cloudflareQueueHandlers().queue(
      stubBatch([message], "{{PROJECT_NAME}}-jobs-dlq"),
      { JOBS_DLQ, QUEUE_PROVIDER: "cloudflare" },
      ctx
    );

    expect(JOBS_DLQ.sent).toStrictEqual([]);
    expect(message.settled.acked).toBe(0);
    expect(message.settled.retries).toStrictEqual([]);
    expect(warnings).toStrictEqual([]);
  });

  it("does not run a job the platform dead-lettered", async () => {
    const ran: number[] = [];
    withJob("exhausted", () => {
      ran.push(1);
    });
    const message = stubMessage({ job: "exhausted", payload: {} });

    await cloudflareQueueHandlers().queue(
      stubBatch([message], "{{PROJECT_NAME}}-jobs-dlq"),
      { QUEUE_PROVIDER: "cloudflare" },
      ctx
    );

    expect(ran).toStrictEqual([]);
    expect(message.settled.acked).toBe(0);
    expect(message.settled.retries).toStrictEqual([]);
    expect(warnings).toStrictEqual([]);
  });

  // Both are the project's own names, and Cloudflare acks a batch nobody settles, so
  // skipping either one would lose jobs.
  async function assertDispatchedFrom(queueName: string): Promise<void> {
    const ran: number[] = [];
    withJob("extra", () => {
      ran.push(1);
    });
    const message = stubMessage({ job: "extra", payload: {} });

    await cloudflareQueueHandlers().queue(
      stubBatch([message], queueName),
      { QUEUE_PROVIDER: "cloudflare" },
      ctx
    );

    expect(ran).toStrictEqual([1]);
    expect(message.settled.acked).toBe(1);
    expect(warnings).toStrictEqual([]);
  }

  it("dispatches a job from an extra job queue", async () => {
    await assertDispatchedFrom("{{PROJECT_NAME}}-jobs-otp");
  });

  it("dispatches a job from a renamed main queue", async () => {
    await assertDispatchedFrom("renamed-jobs");
  });

  it("does not send a wrapped message again from a renamed dead-letter queue", async () => {
    const ran: number[] = [];
    withJob("after", () => {
      ran.push(1);
    });
    const JOBS_DLQ = stubQueue();
    const wrapped = stubMessage({
      body: { job: "doomed", payload: { secret: "payload-text" } },
      failedAt: "2026-01-01T00:00:00.000Z",
      failure: { code: "invalid_job", message: "bad shape" },
      messageId: "msg-0",
    });
    const next = stubMessage({ job: "after", payload: {} });

    await cloudflareQueueHandlers().queue(
      stubBatch([wrapped, next], "renamed-dead-letters"),
      { JOBS_DLQ, QUEUE_PROVIDER: "cloudflare" },
      ctx
    );

    expect(JOBS_DLQ.sent).toStrictEqual([]);
    // Unsettled on purpose: the first ack or retry on a message wins, so either one here
    // would decide for the project's own handler set, which runs after this one.
    expect(wrapped.settled.acked).toBe(0);
    expect(wrapped.settled.retries).toStrictEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0] ?? "").toMatch(
      /msg-1.*"renamed-dead-letters".*DEAD_LETTER_QUEUE/
    );
    expect(warnings[0] ?? "").not.toMatch(/payload-text/);
    expect(ran).toStrictEqual([1]);
    expect(next.settled.acked).toBe(1);
  });

  it("still dead-letters a message that only looks like a wrapped one", async () => {
    const JOBS_DLQ = stubQueue();
    const message = stubMessage({ body: "text", messageId: "msg-0" });

    await cloudflareQueueHandlers().queue(
      stubBatch([message]),
      { JOBS_DLQ, QUEUE_PROVIDER: "cloudflare" },
      ctx
    );

    expect(JOBS_DLQ.sent).toHaveLength(1);
    expect(message.settled.acked).toBe(1);
  });
});

describe("cloudflareQueueHandlers() — the cron tick", () => {
  const ctx = {} as never;
  const at = Date.UTC(2026, 0, 1, 12, 0);

  it("warns and enqueues nothing unless QUEUE_PROVIDER is cloudflare", async () => {
    const JOBS = stubQueue();
    queue.schedules.push(
      defineSchedule({ cron: "* * * * *", job: "example", name: "every" })
    );

    await cloudflareQueueHandlers().scheduled(
      { cron: "* * * * *", scheduledTime: at } as never,
      { JOBS, QUEUE_PROVIDER: "memory" },
      ctx
    );

    expect(JOBS.sent).toStrictEqual([]);
    expect(warnings[0] ?? "").toMatch(/cron tick/);
  });

  it("enqueues one message per due schedule and skips the rest", async () => {
    const JOBS = stubQueue();
    withJob("nightly", () => {});
    queue.schedules.push(
      defineSchedule({
        cron: "* * * * *",
        job: "example",
        name: "every",
        payload: { message: "tick" },
      }),
      defineSchedule({ cron: "0 3 * * *", job: "nightly", name: "at-three" })
    );

    await cloudflareQueueHandlers().scheduled(
      { cron: "* * * * *", scheduledTime: at } as never,
      { JOBS, QUEUE_PROVIDER: "cloudflare" },
      ctx
    );

    expect(JOBS.sent).toStrictEqual([
      {
        body: { job: "example", payload: { message: "tick" } },
        options: undefined,
      },
    ]);
  });

  it("keeps ticking when one schedule cannot be enqueued", async () => {
    const JOBS = stubQueue();
    queue.schedules.push(
      defineSchedule({ cron: "* * * * *", job: "not-registered", name: "bad" }),
      defineSchedule({
        cron: "* * * * *",
        job: "example",
        name: "good",
        payload: { message: "tick" },
      })
    );

    await cloudflareQueueHandlers().scheduled(
      { cron: "* * * * *", scheduledTime: at } as never,
      { JOBS, QUEUE_PROVIDER: "cloudflare" },
      ctx
    );

    expect(JOBS.sent).toHaveLength(1);
    expect(errors[0] ?? "").toMatch(/schedule "bad"/);
  });
});
