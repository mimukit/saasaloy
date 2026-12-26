import {
  listPushDevices,
  removeDeadPushDevices,
} from "@repo/db/repositories/push-devices";
import { PushError } from "@repo/push";
import { QueueError } from "@repo/queue";
import type { Db } from "@repo/db/client";
import type { PushClient, PushFailure } from "@repo/push";
import type {
  PushReceiptsPayload,
  PushSendPayload,
} from "@repo/queue/jobs/push";

// What the two push jobs do, with everything they reach passed in, so a test runs them on
// the test database with a stub vendor. `./push-jobs.ts` passes the real parts.

/** The vendor has most receipts after this long. */
export const RECEIPT_DELAY_SECONDS = 15 * 60;

/** Checks of one send before the job gives up on the receipts that never came. */
export const RECEIPT_ROUNDS = 3;

export interface PushDeliveryDeps {
  push: PushClient;
  /** Open a database client for one step, and close it after. */
  inDb: <T>(body: (db: Db) => Promise<T>) => Promise<T>;
  enqueueReceipts: (
    payload: PushReceiptsPayload,
    delaySeconds: number
  ) => Promise<void>;
  /** Report a failure an operator should see. Never pass a token, a title or a body. */
  report: (message: string, fields: Record<string, unknown>) => void;
}

/** Send one push to the phones the user has now. */
export async function deliverPush(
  deps: PushDeliveryDeps,
  payload: PushSendPayload
): Promise<void> {
  const { push } = deps;
  // Before the read, so a phone that registers while the send runs counts as newer.
  const sentAt = new Date();
  const devices = await deps.inDb((db) =>
    listPushDevices(db, payload.userId, push.provider)
  );
  if (devices.length === 0) {
    return;
  }

  const tickets = await push.send({
    ...(payload.body === undefined ? {} : { body: payload.body }),
    // The app compares it with who is signed in, and hides a push that is not theirs.
    data: { ...payload.data, recipientId: payload.userId },
    id: payload.id,
    title: payload.title,
    to: devices.map((device) => device.token),
  });

  const deviceIds = new Map(devices.map(({ id, token }) => [token, id]));
  const dead: string[] = [];
  const receipts: PushReceiptsPayload["receipts"] = [];
  for (const ticket of tickets) {
    const deviceId = deviceIds.get(ticket.token);
    if (deviceId === undefined) {
      continue;
    }
    if (ticket.accepted) {
      if (ticket.receiptId !== undefined) {
        receipts.push({ deviceId, receiptId: ticket.receiptId });
      }
    } else if (ticket.failure.code === "unregistered") {
      dead.push(deviceId);
    } else {
      reportFailure(deps, "push: a device was refused", ticket.failure);
    }
  }

  // The push is out. From here on a throw would make the queue send it again, and one of the
  // two steps must not stop the other.
  await afterSend(deps, () =>
    deps.inDb((db) => removeDeadPushDevices(db, dead, sentAt))
  );
  if (receipts.length > 0) {
    await afterSend(deps, () =>
      deps.enqueueReceipts(
        {
          provider: push.provider,
          receipts,
          round: 0,
          sentAt: sentAt.toISOString(),
        },
        RECEIPT_DELAY_SECONDS
      )
    );
  }
}

async function afterSend(
  deps: PushDeliveryDeps,
  step: () => Promise<unknown>
): Promise<void> {
  try {
    await step();
  } catch (error) {
    deps.report("push: the work after a send failed", { err: error });
  }
}

/** Read the receipts of one send, and delete the phones the vendor reports as gone. */
export async function checkPushReceipts(
  deps: PushDeliveryDeps,
  payload: PushReceiptsPayload
): Promise<void> {
  const { push } = deps;
  if (payload.provider !== push.provider || payload.receipts.length === 0) {
    // The project changed its provider since the send, and this one knows none of the ids.
    return;
  }

  const answered = await push.receipts(
    payload.receipts.map((receipt) => receipt.receiptId)
  );
  const failures = new Map(
    answered.map(({ failure, receiptId }) => [receiptId, failure])
  );
  const dead: string[] = [];
  const missing: PushReceiptsPayload["receipts"] = [];
  for (const receipt of payload.receipts) {
    const failure = failures.get(receipt.receiptId);
    if (!failures.has(receipt.receiptId)) {
      missing.push(receipt);
    } else if (failure?.code === "unregistered") {
      dead.push(receipt.deviceId);
    } else if (failure !== undefined) {
      reportFailure(deps, "push: the vendor did not deliver", failure);
    }
  }

  await deps.inDb((db) =>
    removeDeadPushDevices(db, dead, new Date(payload.sentAt))
  );

  const round = payload.round + 1;
  if (missing.length > 0 && round < RECEIPT_ROUNDS) {
    await deps.enqueueReceipts(
      { ...payload, receipts: missing, round },
      RECEIPT_DELAY_SECONDS
    );
  }
}

function reportFailure(
  deps: PushDeliveryDeps,
  message: string,
  failure: PushFailure
): void {
  deps.report(message, {
    code: failure.code,
    provider: deps.push.provider,
    providerCode: failure.providerCode,
  });
}

/** Keep `retryable` across the two error types: the consumer reads it off a `QueueError`. */
export async function asQueueWork(work: () => Promise<void>): Promise<void> {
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
