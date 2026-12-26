import { withDb } from "@repo/db/client";
import { createLogger } from "@repo/logger";
import { createPush, PushError } from "@repo/push";
import { createQueue, QueueError } from "@repo/queue";
import { PUSH_RECEIPTS_JOB, setPushRunner } from "@repo/queue/jobs/push";
import { env } from "cloudflare:workers";
import { checkPushReceipts, deliverPush } from "./push-delivery";
import type { HandlerSet } from "../worker";
import type { PushDeliveryDeps } from "./push-delivery";

// Registers the push jobs' runner through the Worker's handler table, as
// `notification-prune.ts` does for its job. The queue consumer comes from the queue
// provider, so the set this returns declares no hook of its own.
//
// `env` comes from `cloudflare:workers`, because a queue message has no request to read one
// off.

/** Register the push runner, and add nothing else to the Worker. */
export function pushHandlers(): HandlerSet {
  setPushRunner({
    receipts: (payload) =>
      asQueueWork(() => checkPushReceipts(deps(), payload)),
    send: (payload) => asQueueWork(() => deliverPush(deps(), payload)),
  });
  return {};
}

function deps(): PushDeliveryDeps {
  const bindings: Record<string, unknown> = env as never;
  const scope = { env: bindings as never, executionCtx: { waitUntil: noop } };
  return {
    enqueueReceipts: (payload, delaySeconds) =>
      createQueue(bindings).enqueue(PUSH_RECEIPTS_JOB, payload, {
        delaySeconds,
      }),
    inDb: (body) => withDb(scope, body),
    push: createPush(bindings),
    report: (message, fields) => {
      createLogger(bindings).error(message, fields);
    },
  };
}

/** Keep `retryable` across the two error types: the consumer reads it off a `QueueError`. */
async function asQueueWork(work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    if (!(error instanceof PushError)) {
      throw error;
    }
    const code =
      error.code === "rate_limited" || error.code === "too_large"
        ? error.code
        : "provider_error";
    throw new QueueError(code, error.message, {
      cause: error,
      providerCode: error.providerCode,
      retryable: error.retryable,
    });
  }
}

function noop(): void {
  // No request to keep alive.
}
