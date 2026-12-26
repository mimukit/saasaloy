import { withDb } from "@repo/db/client";
import { createLogger } from "@repo/logger";
import { createPush } from "@repo/push";
import { createQueue } from "@repo/queue";
import { PUSH_RECEIPTS_JOB, setPushRunner } from "@repo/queue/jobs/push";
import { env } from "cloudflare:workers";
import { asQueueWork, checkPushReceipts, deliverPush } from "./push-delivery";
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

function noop(): void {
  // No request to keep alive.
}
