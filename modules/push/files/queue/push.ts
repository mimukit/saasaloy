import { z } from "@repo/env/zod";
import { defineJob } from "../define";
import type { Job, JobContext } from "../provider";

// The two push jobs, as the `queue.jobs` table registers them.
//
// This file holds no query and no send. A job file in `packages/queue` that imported
// `@repo/db` would pull the schema barrel's `import.meta.glob` into a workspace that does
// not compile with Vite's types. So `apps/api/src/lib/push-jobs.ts` hands in the functions
// that do the work, through `setPushRunner`, when the Worker loads.

/** Sends one push to every phone of one user. `sendPush` in `apps/api` enqueues it. */
export const PUSH_SEND_JOB = "push.send";

/** Asks the vendor what became of the pushes one send made. The send enqueues it, delayed. */
export const PUSH_RECEIPTS_JOB = "push.receipts";

const sendPayload = z.object({
  body: z.string().optional(),
  data: z.record(z.string(), z.string()),
  /** The same on every retry of this message, so a repeat replaces the first push. */
  id: z.string().min(1),
  title: z.string().min(1),
  /**
   * The user, never their tokens: the job reads the phones when it runs, so a phone that
   * signed out or changed hands while the message waited gets nothing.
   */
  userId: z.string().min(1),
});
export type PushSendPayload = z.infer<typeof sendPayload>;

const receiptsPayload = z.object({
  provider: z.string().min(1),
  receipts: z.array(z.object({ deviceId: z.string(), receiptId: z.string() })),
  /** How many checks came before this one. */
  round: z.number().int().nonnegative(),
  /** When the send read the phones, as an ISO string. */
  sentAt: z.iso.datetime(),
});
export type PushReceiptsPayload = z.infer<typeof receiptsPayload>;

export interface PushRunner {
  send(payload: PushSendPayload): Promise<void>;
  receipts(payload: PushReceiptsPayload): Promise<void>;
}

let runner: PushRunner | undefined;

/** Tell the jobs how to work. `apps/api/src/lib/push-jobs.ts` calls this once. */
export function setPushRunner(run: PushRunner): void {
  runner = run;
}

/** A missing runner throws, so the message lands in the dead-letter queue, not in silence. */
function requireRunner(): PushRunner {
  if (!runner) {
    throw new Error(
      "A push job ran before apps/api registered its runner. Check that apps/api/src/worker.ts lists pushHandlers() in its handlers."
    );
  }
  return runner;
}

export const pushSendJob = (): Job =>
  defineJob({
    handler: (payload: PushSendPayload, ctx: JobContext) =>
      ctx.step("send", () => requireRunner().send(payload)),
    name: PUSH_SEND_JOB,
    schema: sendPayload,
  });

export const pushReceiptsJob = (): Job =>
  defineJob({
    handler: (payload: PushReceiptsPayload, ctx: JobContext) =>
      ctx.step("receipts", () => requireRunner().receipts(payload)),
    name: PUSH_RECEIPTS_JOB,
    schema: receiptsPayload,
  });
