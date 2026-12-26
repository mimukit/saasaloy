import { withDb } from "@repo/db/client";
import { registerPushDevice } from "@repo/db/repositories/push-devices";
import { sessions } from "@repo/db/schema/auth";
import { seedId } from "@repo/db/seed/id";
import { testDatabase } from "@repo/db/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sendPush } from "./send-push";
import type { Db } from "@repo/db/client";
import type { QueueClient } from "@repo/queue";

// What `sendPush` queues. The queue is a recorder, so the project's QUEUE_PROVIDER does not
// matter here.
//
// In the saasaloy repo this file is named `.vitest.ts`, so `pnpm test:modules` does not
// collect it. The descriptor renames it.

const { enqueue } = vi.hoisted(() => ({
  enqueue: vi.fn<QueueClient["enqueue"]>(),
}));

vi.mock(import("@repo/queue"), async (original) => ({
  ...(await original()),
  createQueue: () => ({
    enqueue,
    enqueueBatch: vi.fn<QueueClient["enqueueBatch"]>(),
    provider: "recorder",
  }),
}));

const database = testDatabase();
const member = seedId("users", "member");

function inDb<T>(body: (db: Db) => Promise<T>): Promise<T> {
  return withDb(
    {
      env: database.env,
      executionCtx: {
        waitUntil: () => {
          // A test has no request to keep alive.
        },
      },
    },
    body
  );
}

async function givePhone(userId: string): Promise<void> {
  const sessionId = crypto.randomUUID();
  await inDb(async (db) => {
    await db.insert(sessions).values({
      audience: "client",
      expiresAt: new Date(Date.now() + 60_000),
      id: sessionId,
      token: sessionId,
      userId,
    });
    await registerPushDevice(db, {
      id: crypto.randomUUID(),
      platform: "android",
      provider: "stub",
      sessionId,
      token: "t1",
      userId,
    });
  });
}

describe(sendPush, () => {
  beforeEach(() => {
    enqueue.mockReset().mockResolvedValue();
  });

  it("queues one job that names the user and no token", async () => {
    await givePhone(member);
    const result = await inDb((db) =>
      sendPush(db, {
        body: "It left today.",
        data: { orderId: "42" },
        id: "n1",
        title: " Your order shipped ",
        url: "/orders/42",
        userId: member,
      })
    );

    expect(result).toStrictEqual({ queued: true });
    expect(enqueue).toHaveBeenCalledExactlyOnceWith("push.send", {
      body: "It left today.",
      data: { orderId: "42", url: "/orders/42" },
      id: "n1",
      title: "Your order shipped",
      userId: member,
    });
  });

  it("queues nothing for a user with no phone", async () => {
    const result = await inDb((db) =>
      sendPush(db, { title: "Hi", userId: member })
    );

    expect(result).toStrictEqual({ queued: false, reason: "no_device" });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("answers, and does not throw, when the queue refuses", async () => {
    await givePhone(member);
    enqueue.mockRejectedValue(new Error("queue down"));
    const result = await inDb((db) =>
      sendPush(db, { title: "Hi", userId: member })
    );

    expect(result).toStrictEqual({ queued: false, reason: "failed" });
  });

  it("answers, and does not throw, when the database fails", async () => {
    const broken = {
      select: () => {
        throw new Error("no such table");
      },
    } as never;

    await expect(
      sendPush(broken, { title: "Hi", userId: member })
    ).resolves.toStrictEqual({ queued: false, reason: "failed" });
  });

  it("throws on a blank title", async () => {
    await expect(
      inDb((db) => sendPush(db, { title: " ", userId: member }))
    ).rejects.toThrow(/title is empty/);
  });

  it.each(["https://evil.example/", "//evil.example/", "/\\evil", "orders"])(
    "throws on the url %s",
    async (url) => {
      await expect(
        inDb((db) => sendPush(db, { title: "Hi", url, userId: member }))
      ).rejects.toThrow(/not a screen path/);
    }
  );
});
