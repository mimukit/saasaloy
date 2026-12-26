import { hasPushDevice } from "@repo/db/repositories/push-devices";
import { createLogger } from "@repo/logger";
import { createQueue } from "@repo/queue";
import { PUSH_SEND_JOB } from "@repo/queue/jobs/push";
import { env } from "cloudflare:workers";
import type { Db } from "@repo/db/client";
import type { PushSendPayload } from "@repo/queue/jobs/push";

// The one function the api calls to push something to a person's phones:
//
//   await withDb(c, (db) =>
//     sendPush(db, { userId, title: "Your order shipped", url: "/orders/42" })
//   );
//
// It enqueues one job and returns. The job reads the phones when it runs. With the
// `notification` module installed, call `notify` instead: it saves the message, respects the
// user's opt-outs, and pushes.
//
// Call it after the change it reports is committed. A push cannot be rolled back.

export interface SendPushInput {
  /** The user whose phones get it. */
  userId: string;
  title: string;
  body?: string;
  /** The mobile app screen a tap opens, such as `/orders/42`. */
  url?: string;
  /** More values for the app. The keys `url` and `recipientId` are taken. */
  data?: Record<string, string>;
  /** Names the push. Defaults to a random id. */
  id?: string;
}

/** What `sendPush` did. */
export type SendPushResult =
  | { readonly queued: true }
  | { readonly queued: false; readonly reason: "no_device" | "queue_failed" };

/**
 * Queue a push to every phone of one user.
 *
 * Throws on a blank title or a `url` that is not an app path, because both are bugs in the
 * caller. A queue that refuses the job is logged and answered, never thrown: the caller's
 * own work is done, and a missed push must not fail it.
 */
export async function sendPush(
  db: Db,
  input: SendPushInput
): Promise<SendPushResult> {
  const title = input.title.trim();
  if (title.length === 0) {
    throw new Error("sendPush: the title is empty.");
  }
  if (input.url !== undefined && !isScreenPath(input.url)) {
    throw new Error(
      `sendPush: url "${input.url}" is not a screen path. Pass a path that starts with "/" and not "//", such as "/settings".`
    );
  }

  // Most users of a web app have no phone here, and a job for each would cost queue quota.
  if (!(await hasPushDevice(db, input.userId))) {
    return { queued: false, reason: "no_device" };
  }

  const payload: PushSendPayload = {
    ...(input.body?.trim() ? { body: input.body } : {}),
    data: {
      ...input.data,
      ...(input.url === undefined ? {} : { url: input.url }),
    },
    id: input.id ?? crypto.randomUUID(),
    title,
    userId: input.userId,
  };
  const bindings: Record<string, unknown> = env as never;
  try {
    await createQueue(bindings).enqueue(PUSH_SEND_JOB, payload);
  } catch (error) {
    createLogger(bindings).error("push: the job was not queued", {
      err: error,
    });
    return { queued: false, reason: "queue_failed" };
  }
  return { queued: true };
}

/** The rule `notify` has for `href`: a path on this app, never a full URL. */
function isScreenPath(url: string): boolean {
  return url.startsWith("/") && !url.startsWith("//") && !url.includes("\\");
}
