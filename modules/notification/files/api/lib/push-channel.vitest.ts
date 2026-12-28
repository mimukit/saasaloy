import { withDb } from "@repo/db/client";
import {
  listNotifications,
  setPreference,
} from "@repo/db/repositories/notifications";
import { registerPushDevice } from "@repo/db/repositories/push-devices";
import { sessions } from "@repo/db/schema/auth";
import { seedId } from "@repo/db/seed/id";
import { testDatabase } from "@repo/db/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { notify } from "./notify";
import type { Db } from "@repo/db/client";
import type { QueueClient } from "@repo/queue";

// `notify` with the `push` module installed: it queues a push for a notification it wrote,
// and none for a category the user turned off. The queue is a recorder.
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

async function givePhone(): Promise<void> {
  const sessionId = crypto.randomUUID();
  await inDb(async (db) => {
    await db.insert(sessions).values({
      audience: "client",
      expiresAt: new Date(Date.now() + 60_000),
      id: sessionId,
      token: sessionId,
      userId: member,
    });
    await registerPushDevice(db, {
      id: crypto.randomUUID(),
      platform: "android",
      provider: "stub",
      sessionId,
      token: "t1",
      userId: member,
    });
  });
}

function send(category: string) {
  return inDb((db) =>
    notify(db, {
      body: "Two of three files went through.",
      category,
      href: "/files",
      title: "Your upload finished",
      userId: member,
    })
  );
}

describe("notify with push", () => {
  beforeEach(async () => {
    enqueue.mockReset().mockResolvedValue();
    await givePhone();
  });

  it("queues a push for an opted-in user, and a tap opens that notification", async () => {
    const result = await send("product");

    expect(result.written).toBeTruthy();

    const id = result.written ? result.id : "";

    expect(enqueue).toHaveBeenCalledExactlyOnceWith("push.send", {
      body: "Two of three files went through.",
      data: {
        href: "/files",
        notificationId: id,
        url: `/notifications?open=${id}`,
      },
      id,
      title: "Your upload finished",
      userId: member,
    });
  });

  it("queues none for an opted-out user", async () => {
    await inDb((db) => setPreference(db, member, "product", false));

    await expect(send("product")).resolves.toMatchObject({ written: false });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("queues a required category even with an opt-out row for it", async () => {
    await inDb((db) => setPreference(db, member, "account", false));
    await send("account");

    expect(enqueue).toHaveBeenCalledOnce();
  });

  it("keeps the notification when the queue refuses the push", async () => {
    enqueue.mockRejectedValue(new Error("queue down"));

    await expect(send("product")).resolves.toMatchObject({ written: true });

    const page = await inDb((db) => listNotifications(db, member));

    expect(page.rows[0]?.title).toBe("Your upload finished");
  });
});
