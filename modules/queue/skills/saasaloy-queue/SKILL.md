---
name: saasaloy-queue
description: Runbook for the queue capability — provider-agnostic background work in packages/queue, with a job table, a schedule table and per-provider modules. Use when enqueueing a job from a route, writing a job handler, scheduling one with cron, choosing or switching QUEUE_PROVIDER, reading a QueueError, reading the dead-letter queue, or writing a custom queue provider.
---

# queue — provider-agnostic background work from `packages/queue`

`packages/queue` (`@repo/queue`) is the capability core: a job table, a schedule table, a five-field cron matcher, and a **provider registry**. It has **zero runtime dependencies** and knows nothing about any particular queue service. Each provider ships as its own module, dropping one file into `src/providers/` and registering itself in the `providers` array in `src/index.ts`.

Callers import `@repo/queue`, call `createQueue(env)`, and never learn which provider carries the work. It is the same shape as `@repo/email`, on purpose (ADR 0033).

## Enqueue from a route

```ts
import { createQueue } from "@repo/queue";

app.post("/digest", async (c) => {
  await createQueue(c.env).enqueue("send-digest", { userId: c.get("userId") });
  return c.json({ queued: true });
});
```

`createQueue(env)` takes the whole environment. Which key the active provider reads is precisely what the route must not know. It throws a plain `Error` when `QUEUE_PROVIDER` is unset or names a provider that is not installed — there is no default in either direction.

`enqueue(name, payload?, options?)` accepts `{ delaySeconds }`. It throws `QueueError("unknown_job")` for an unregistered name and `QueueError("invalid_job")` when the payload fails the job's schema; neither reaches a provider and neither is retryable.

### Enqueue many jobs at once

A job that fans out into many child jobs sends them in one `enqueueBatch` call. Each item is `{ job, payload?, options? }`, the same three arguments as `enqueue`:

```ts
await createQueue(env).enqueueBatch(
  userIds.map((userId) => ({ job: "send-digest", payload: { userId } }))
);
```

- **Every item is looked up and validated before the first is sent.** One `unknown_job` or `invalid_job` refuses the whole list. The message names the item, counted from 0, and nothing was sent.
- **An empty list resolves and sends nothing.**
- **`options` belong to one item.** A `delaySeconds` on one item does not hold the others.
- **The provider picks the calls.** `queue-cloudflare` groups the items into `sendBatch` calls. A provider with no `enqueueBatch`, `queue-memory` included, gets one `enqueue` per item, in order.

**A batch is not atomic.** When a call fails, the batch stops there and the items of earlier calls stay sent. The `QueueError` keeps the `code` and `retryable` of the failure, and `unsent` holds the indexes of the items the service did not confirm. Send only those again:

```ts
import { createQueue, QueueError } from "@repo/queue";

try {
  await createQueue(env).enqueueBatch(items);
} catch (error) {
  if (!(error instanceof QueueError && error.unsent)) {
    throw error;
  }
  const unsent = new Set(error.unsent);
  await saveForLater(items.filter((_, index) => unsent.has(index))); // your own function
}
```

- **Do not store the rest and also throw.** In a job handler, the throw delivers the parent again, and it sends the whole list on top of the stored rest.
- **`retryable: true` does not mean that nothing was sent.** A job handler that lets the error through is delivered again and sends the whole list again, so the earlier children run twice. Their handlers must be idempotent, or the parent must record how far it got.
- **An item of the failed call is in `unsent` and can have arrived all the same**, for example when the connection drops before the answer.
- **`unsent` is `undefined` when the provider did not say what it sent.** Then any item may have been sent. The providers of Saasaloy always set it.

## Write a job

A job lives in `@queue/jobs/<name>.ts` and exports a **factory**, because the `jobs` table registers a call and that is what an install patch appends and a `remove` takes back out. `src/jobs/example.ts` is the worked example; copy it.

```ts
import { defineJob } from "../define";
import type { Job } from "../provider";

export const sendDigestJob = (): Job =>
  defineJob<{ userId: string }>({
    name: "send-digest",
    schema: digestPayload, // optional; any Standard Schema (zod, valibot, arktype)
    handler: async ({ userId }, ctx) => {
      const user = await ctx.step("load-user", () => loadUser(userId));
      await ctx.step("send", () => sendMail(user));
    },
  });
```

Then add `sendDigestJob()` to the `jobs` array in `src/index.ts`.

`ctx` carries `attempt`, `step(name, fn)` and `sleep(seconds)`. `step` and `sleep` are the durable half of the contract: a provider that can checkpoint replays a recorded step and resumes after a sleep, and one that cannot runs the step inline and returns from the sleep at once. Writing a handler against `ctx` costs nothing now and is what makes `durable: true` portable when the Cloudflare Workflows path lands (issue #131).

There is no `dedupeKey`. A job that must not run twice checks its own table in the handler.

## Schedule a job

```ts
export const nightlyDigest = () =>
  defineSchedule({ name: "nightly-digest", cron: "0 2 * * *", job: "send-digest" });
```

Add the call to the `schedules` array in `src/index.ts`. The expression is five fields, UTC, minute resolution: `*`, a number, `a-b`, `a,b,c`, `*/n` and `a-b/n`. Named months and weekdays, `?`, `L`, `W` and `#` are rejected at `defineSchedule`, so a malformed expression throws at module load rather than never firing. A schedule finer than one minute is not supported.

A provider's cron tick calls `dueSchedules(now)` and enqueues one message per hit. The tick never runs a job inline, so a scheduled run gets the same retries and dead-lettering as any other.

## `QueueError`

One error shape, five codes.

| Code | Retryable | Raised by |
| --- | --- | --- |
| `invalid_job` | no | the core, when a payload fails the job's schema |
| `unknown_job` | no | the core, when no job is registered under the name |
| `too_large` | no | a provider, when the payload exceeds the service's limit |
| `rate_limited` | usually | a provider |
| `provider_error` | provider's call | a provider, or the core wrapping a raw throw |

A provider maps its vendor code onto one of these and keeps the raw value in `providerCode`. A failed `enqueueBatch` also sets `unsent`; see [Enqueue many jobs at once](#enqueue-many-jobs-at-once). The core never retries: `retryable` is the flag a consumer reads to choose between another delivery and the dead-letter queue.

## Providers

| Module | `QUEUE_PROVIDER` | Carries work with | Use it for |
| --- | --- | --- | --- |
| `queue-cloudflare` | `cloudflare` | Cloudflare Queues and one Cron Trigger | staging and production |
| `queue-memory` | `memory` | the same Worker, inline | local dev and tests |

`QUEUE_PROVIDER` is required in both directions. Install a provider and set the variable; installing one without setting it throws at `createQueue`, and setting it to a provider that is not installed throws too.

## `queue-cloudflare`

```sh
saasaloy add queue-cloudflare
```

`add` takes one module per call. The `queue` core arrives with the provider through `dependsOn`, so do not name it as a second argument.

The module patches `apps/api/wrangler.jsonc` with two producer bindings (`JOBS` → `<project>-jobs`, `JOBS_DLQ` → `<project>-jobs-dlq`, where `<project>` is the project name `saasaloy add` read from `saasaloy.json`), one consumer on `<project>-jobs`, and one `* * * * *` Cron Trigger. It registers `cloudflare()` in the `providers` array in `packages/queue/src/index.ts` and `cloudflareQueueHandlers()` in the `handlers` array in `apps/api/src/worker.ts`. Both handlers gate on `QUEUE_PROVIDER`: when it names anything but `cloudflare` they write one warn line and return, so switching providers without removing this module does not run every job twice.

A job declared `durable: true` is refused at `enqueue` with `QueueError("provider_error")` rather than run as a plain message. Cloudflare Queues cannot checkpoint, and downgrading in silence would drop the replay the handler asked for. The Workflows path is issue #131.

### Batches

`enqueueBatch` sends the items in order with [`sendBatch`](https://developers.cloudflare.com/queues/configuration/javascript-apis/), one call after another. Each call holds at most 100 messages and 256 KB, the [Queues limits](https://developers.cloudflare.com/queues/platform/limits/) read 2026-12-26, where 1 KB is 1000 bytes and each message carries about 100 bytes of metadata. So 250 small jobs take 3 calls and not 250. The number of queue operations stays the same, because Cloudflare counts messages, not calls.

One message can hold 128 KB. The provider measures the whole list first, so a larger message throws `QueueError("too_large")` with nothing sent, and so does a `durable: true` job or a missing binding. Store large data in a table or in storage, and send its id.

### The first deploy creates the queues

The bindings name queues, and `wrangler deploy` creates each producer queue the account does not have yet: `<project>-jobs` and `<project>-jobs-dlq`, since the dead-letter queue has a producer binding too. A later deploy finds both by name and creates nothing. You run no `wrangler queues create`. `queue-memory` exists so local development needs neither an account nor the queues.

### What the Workers Free plan allows

Cloudflare Queues is on the Workers Free plan [since 2026-02-04](https://developers.cloudflare.com/changelog/post/2026-02-04-queues-free-plan/), so `queue-cloudflare` needs no paid plan. The numbers below are from Cloudflare's [Queues pricing](https://developers.cloudflare.com/queues/platform/pricing/) and [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) pages, read 2026-12-26.

| Limit | Workers Free | Workers Paid |
| --- | --- | --- |
| Queue operations | 10,000 a day | 1,000,000 a month included, then $0.40 a million |
| Message retention | 24 hours at most | 4 days by default, up to 14 days |
| CPU time per invocation | 10 ms | 30 seconds by default, up to 5 minutes |
| Subrequests per invocation | 50, and 1,000 to Cloudflare services such as KV | 10,000 by default |
| Cron Triggers per account | 5 | 1,000 |

- **A small job costs about three operations**: one write, one read and one delete, each counted per 64 KB. So Workers Free carries about 3,300 jobs a day. Each retry adds a read, and a move to the dead-letter queue adds a write.
- **A batch shares one invocation.** The consumer takes up to 10 messages (`max_batch_size`), and all of them spend the same 10 ms of CPU and the same 50 subrequests. Time spent waiting on a `fetch` is not CPU time. Lower `max_batch_size` when a job is heavy.
- **The module's `* * * * *` trigger uses one of the 5 Cron Triggers**, which every Worker on the account shares.
- **A message older than 24 hours is deleted**, in `<project>-jobs` and in `<project>-jobs-dlq`.

Move to Workers Paid when a project needs more operations, more CPU time or longer retention. Nothing in the module changes, but deploy once after the upgrade: a version deployed before it keeps the Free CPU limit. To keep messages longer, set the retention on each queue with [`wrangler queues update <queue> --message-retention-period-secs <seconds>`](https://developers.cloudflare.com/queues/reference/wrangler-commands/#queues-update), because Cloudflare does not say whether a queue created on Free gets the longer default.

### `wrangler dev` does not deliver a message to your consumer

`wrangler dev` binds `JOBS` and `JOBS_DLQ` locally and a `send()` against them succeeds, so the producer half runs offline with no account. It stops there. The local runtime does not hand the message back to the `queue` export, so a handler you are developing never runs, and no error says so. The cron trigger does not fire on its own either; trigger it by hand:

```sh
curl "http://127.0.0.1:8787/cdn-cgi/local/scheduled"
```

That runs `scheduled()` and enqueues the due schedules, and there the trail ends locally. **Develop a handler against `queue-memory`, which runs it inline**, and use `wrangler dev` under `queue-cloudflare` to check the bindings and the tick. The ack, retry and dead-letter split is covered by unit tests against a stubbed batch; proving it live needs a deployed Worker and a real queue.

### The two knobs

Everything else in the consumer entry is Cloudflare's default and is fine. These two are worth turning:

- **`max_retries: 3`** in `apps/api/wrangler.jsonc`. How many deliveries a message gets before the platform routes it to `<project>-jobs-dlq` itself. Raise it for work that fails on a flaky upstream; lower it for work whose retry costs money.
- **`backoffBaseSeconds`**, the first retry delay, passed to `cloudflareQueueHandlers({ backoffBaseSeconds: 30 })`. Each attempt doubles it, so the default gives 30, 60 and 120 seconds under `max_retries: 3`. A retryable failure is asked for again with that delay; a non-retryable one is sent to `JOBS_DLQ` and acked at once, without burning the attempts.

### Read the dead-letter queue

`<project>-jobs-dlq` has a producer binding and no consumer, so a failed job waits there until Cloudflare deletes it. The [default](https://developers.cloudflare.com/queues/configuration/dead-letter-queues/) is four days on Workers Paid, and at most 24 hours on Workers Free. To store or report failed jobs, consume that queue in the same Worker.

1. Add a consumer to `queues.consumers` in `apps/api/wrangler.jsonc`, next to the one for `<project>-jobs`:

   ```jsonc
   { "queue": "<project>-jobs-dlq", "max_batch_size": 10, "max_retries": 3 }
   ```

2. Write a handler set, for example in `apps/api/src/dead-letters.ts`:

   ```ts
   import type { HandlerSet } from "./worker";

   export function deadLetterHandlers(): HandlerSet {
     return {
       async queue(batch) {
         if (batch.queue !== "<project>-jobs-dlq") {
           return;
         }
         for (const message of batch.messages) {
           try {
             await saveFailedJob(message.id, message.body); // your own function
             message.ack();
           } catch (error) {
             console.error(`[dead-letters] ${message.id} was not saved`, error);
             message.retry({ delaySeconds: 60 });
           }
         }
       },
     };
   }
   ```

3. Add it after the spread in `apps/api/src/worker.ts`: `handlers: [...workerHandlers, deadLetterHandlers()]`.

**Check `batch.queue` first.** A Worker has one `queue` export, and `defineWorker` gives every batch to every handler set. Without the check, your handler also acks messages of `<project>-jobs`. `cloudflareQueueHandlers()` skips `<project>-jobs-dlq` and runs the jobs of every other queue the Worker consumes, so a second job queue such as `<project>-jobs-otp` needs only its own entry in `queues.consumers`.

A message in the dead-letter queue has one of two shapes:

| Who sent it | When | Body |
| --- | --- | --- |
| the provider's handler | the failure is not retryable, or the message names no job | `{ body, failedAt, failure: { code, message, providerCode? }, messageId }`, where `body` is the original message, normally `{ job, payload }` |
| Cloudflare | the retries ran out | the original `{ job, payload }`, with no failure detail |

Three rules for the handler:

- **Make the save idempotent.** Delivery is at-least-once here too, so use `message.id` as the unique key.
- **Expect to lose a message that keeps failing.** This consumer has no dead-letter queue of its own, so Cloudflare deletes a message when its retries run out.
- **Run a job again only on purpose.** Fix the cause, then call `createQueue(env).enqueue(job, payload)` from a route or a script. A handler that enqueues every dead letter again makes a loop.

**A renamed dead-letter queue needs its name in two places.** If `dead_letter_queue` in `apps/api/wrangler.jsonc` is not `<project>-jobs-dlq`, set `DEAD_LETTER_QUEUE` in `packages/queue/src/providers/cloudflare.ts` to the same name before you consume that queue. `saasaloy update` keeps your edit. Without it, the provider takes those batches too:

- A `{ job, payload }` body from Cloudflare looks the same as a new job, so the failed job runs again.
- A body the provider wrapped is left for your handler set, with one warning in the log. The provider does not ack it, retry it or send it again. If no handler set of yours settles it, Cloudflare acks it when the batch ends.

A renamed main queue needs no edit here.

### What the tick costs

The Cron Trigger fires every minute, which is **1,440 Worker invocations a day** whether a schedule is due or not. A tick with nothing due does one `dueSchedules(now)` call in memory and returns, so the CPU cost is negligible, but the invocation count is real and it is what buys minute resolution for the whole schedule table. If nothing in the project is scheduled, remove the trigger from `apps/api/wrangler.jsonc`; the producer and consumer keep working without it.

### Overlapping runs

Cloudflare gives no lock. A schedule that fires every minute while its job takes 90 seconds has two runs in flight, and a retry can overlap the delivery it is retrying. The tick enqueues rather than running inline, which keeps the tick itself short, but it does not serialize anything. A job that must not overlap takes its own lock — a database row, or a KV key with a TTL once the `kv` capability lands (issue #129) — in the handler. The capability ships no lock of its own.

### Write an idempotent handler

Cloudflare Queues is at-least-once. A message can be delivered twice with no failure anywhere, so **every handler must be safe to run twice**. There is no `dedupeKey` and there will not be one: the check belongs where the work is, because only the handler knows what "already done" means.

```ts
export const chargeInvoiceJob = (): Job =>
  defineJob<{ invoiceId: string }>({
    name: "charge-invoice",
    handler: async ({ invoiceId }, ctx) => {
      const invoice = await ctx.step("load", () => db.invoice(invoiceId));
      if (invoice.chargedAt) return; // a second delivery, or a retry after a timeout
      await ctx.step("charge", () => payments.charge(invoice));
      await ctx.step("mark", () => db.markCharged(invoiceId));
    },
  });
```

Read state and return early, or write through a unique key and let the constraint reject the duplicate. Do not use `ctx.attempt` as the test: attempt 0 can arrive twice.

## `queue-memory`

```sh
saasaloy add queue-memory
```

The `queue` core arrives through `dependsOn` here too.

The local provider. It runs the job **inline, in the same Worker, the moment it is enqueued**, so `pnpm dev` and `pnpm test` need no Cloudflare account, no paid plan and no network. It adds nothing but its `queue.providers` row: no binding, no cron trigger, no handler set, no env var of its own. Set `QUEUE_PROVIDER=memory` in `packages/env/.env`, run `pnpm env:setup`, and background work runs.

Install both providers side by side and let the variable choose. `QUEUE_PROVIDER=memory` locally, `cloudflare` in staging and production. The Cloudflare handlers stay installed and warn-and-return while `memory` is selected, so nothing runs twice. One caveat if you switch a **deployed** Worker from `cloudflare` to `memory`: the gated consumer returns without running the job, and Cloudflare acks a batch whose handler returns without an error, so any message still in `<project>-jobs` is lost. Drain the queue before you switch.

Four ways it differs from production, each deliberate:

- **A handler's failure does not reach the caller.** `enqueue` records the failure and returns, because that is what a real enqueue does: the service accepts the message and the handler fails later, on the consumer. A route that behaved differently here would defeat the point of developing against this provider. Pass `memory({ rethrow: true })` in a test that wants the throw at the call site.
- **`delaySeconds` is recorded, not slept.** Holding a `pnpm dev` request for ten minutes is not a useful simulation. The number is on the run so a test can assert on it.
- **A batch runs its items one after another, inline.** A failed handler does not stop the next item. With `memory({ rethrow: true })` the batch stops at the first failed handler, and `unsent` starts at that item although it ran.
- **`durable: true` warns instead of being refused.** Nothing here survives the process, so nothing here is durable either, but refusing would mean a handler written for the Workflows path (issue #131) could not be run locally at all. The steps run inline and are recorded. Do not read a passing local run as proof the job resumes.

### Assert on what it recorded

The factory returns the provider **and** its recorder. Keep the value; `createQueue(env)` gives you the client, not the provider.

```ts
import { createQueue, queue } from "@repo/queue";
import { memory } from "@repo/queue/providers/memory";

const jobs = memory();
queue.providers.push(jobs); // in a project, the install patch has already done this

await createQueue({ QUEUE_PROVIDER: "memory" }).enqueue("send-digest", { userId: "u1" });

jobs.ran;       // [{ job, payload, delaySeconds?, steps, sleeps }] — every run, in order
jobs.failed;    // the subset whose handler threw, each with a normalized `error`
jobs.steps;     // every ctx.step name across every run, flattened
jobs.sleeps;    // every ctx.sleep duration, in seconds
jobs.scheduled; // every schedule runDue fired
jobs.reset();   // clear all five between tests
```

`runDue(at, env?)` stands in for the cron tick with no trigger and no clock:

```ts
await jobs.runDue(new Date("2026-09-08T02:00:00Z"));
```

It matches the schedule table against that UTC minute and **enqueues** each hit rather than calling the handler itself, exactly as the Cloudflare tick does, so a scheduled run goes through the same path as one a route enqueued. `env` defaults to selecting this provider.

## Write a third provider

One file in `src/providers/`, exporting a factory that returns a `QueueProvider`: a `name` and an `enqueue(env, job, payload, options)`. Add the optional `enqueueBatch(env, items)` when the service has a batch call; without it the core calls `enqueue` once per item. The core has already looked the job up and validated the payload by the time you are called, so serialize `{ job: job.name, payload }` and send it. Read the binding or secret off `env` inside that file and nowhere else, map every vendor failure onto `QueueError`, and set `retryable` honestly; a wrong `true` means the job runs twice. Honour `delaySeconds`, and refuse `job.durable` unless you can genuinely checkpoint.

A provider whose service pushes work back into the Worker ships a second exported factory returning `{ queue?, scheduled? }` and adds it to the `handlers` array in `apps/api/src/worker.ts` with a `worker.handlers` row. That handler must gate on `QUEUE_PROVIDER` and settle every message on every branch. `queue-cloudflare` is the worked binding example and `queue-memory` the local one; the authoring rules are in `.agents/skills/create-provider/`, mode `queue`.

### Prove it with the contract suite

A project with testing on has `packages/queue/src/testing/contract.ts`, the cases every `queue` provider passes. Call it from a test file beside your provider:

```ts
// packages/queue/src/providers/mine.contract.test.ts
import { queueContract } from "../testing/contract";
import { mine } from "./mine";

queueContract("mine", () => mine());
```

The third argument is optional. `env` returns the env your provider reads. `received` returns the jobs the service has taken, and without it the suite cannot tell a delivered job from a lost one, so it leaves those cases out. `failures` takes recorded vendor failures. `openBindings` from `@repo/workers-testing` gives a real local queue: `cloudflare.contract.test.ts` shows it. With testing off, run `saasaloy testing tests-after` to get the file.

## Removal

Remove the dependents first. `queue-cloudflare` and `queue-memory` depend on `queue`, and so does `subscription`. `remove queue` refuses while any of them is installed. `--force` overrides the refusal, and it leaves the dependents broken.

`saasaloy remove queue-<provider>` deletes the provider file, and the render without the module drops its row from `providers.generated.ts`. `queue-cloudflare` also reverses its `wrangler-binding` patches, and its `handlers` row leaves `apps/api/src/worker.generated.ts`. Messages still in the Cloudflare queue survive. Drain them before you remove, or they are never consumed.

`saasaloy remove queue` then deletes the `packages/queue` workspace (`index.ts`, `define.ts`, `provider.ts`, `cron.ts`, `jobs/example.ts`, `env-preset.ts`) and drops the `api.envPresets` row that adds the queue preset to `apps/api/src/env.generated.ts`. A job file you added under `src/jobs/` is untracked, so `remove` leaves it. The same run takes the `@repo/queue` line out of `apps/api/package.json`, because the render without the module has no such line. Run `pnpm install` afterwards. A file you edited by hand since `add` stays on disk, untracked, with one line in the report. `remove` does not edit `packages/env/.env`, so delete the `QUEUE_PROVIDER` lines by hand.

Every route that imports `@repo/queue` to enqueue stops compiling.

## Failure modes

- `QUEUE_PROVIDER is not set.` thrown by `createQueue(env)`. The key is required even with one provider installed. Set it in `packages/env/.env` and run `pnpm env:setup`.
- `QUEUE_PROVIDER is "<x>", which is not registered.` Fix the value or `saasaloy add queue-<x>`.
- `QueueError("unknown_job")` with `No job named "<name>" is registered.` Add the job to the `jobs` list in the queue `index.ts`.
- `QueueError("invalid_job")` with `Payload for job "<name>" failed validation`. The payload does not match the job schema. Fix the caller. The consumer sends it to the dead-letter queue, because it is never retryable.
- `QueueError("provider_error")` with ``No `<binding>` Queues binding on this Worker's env.`` from `queue-cloudflare`. Check the queue producer entry in `apps/api/wrangler.jsonc`.
- `[queue] left message <id> from "<x>" alone` in the Worker log. `<x>` is a dead-letter queue the provider does not know. Set `DEAD_LETTER_QUEUE` in `packages/queue/src/providers/cloudflare.ts` to `<x>`, and check that a handler set of yours reads that queue.
- Any other `QueueError`. Branch on `code` (`invalid_job`, `unknown_job`, `too_large`, `rate_limited`, `provider_error`). The package never retries. The consumer reads `retryable` to decide.

## Next

Run `saasaloy-api` to enqueue a job from a route.
