import { beforeEach, describe, expect, it, vi } from "vitest";
import { pushReceiptsJob, pushSendJob, setPushRunner } from "./push";
import type { PushRunner } from "./push";
import type { JobContext } from "../provider";

const ctx: JobContext = {
  attempt: 0,
  sleep: () => Promise.resolve(),
  step: async (_name, run) => await run(),
};

const SEND = { data: {}, id: "n1", title: "Hello", userId: "ana" };
const RECEIPTS = {
  provider: "expo",
  receipts: [{ deviceId: "d1", receiptId: "r1" }],
  round: 0,
  sentAt: "2026-12-26T10:00:00.000Z",
};

// Runs first: the runner is module state, and nothing takes it out again.
describe("the push jobs with no runner", () => {
  it("throw before apps/api registered one", async () => {
    await expect(pushSendJob().run(SEND, ctx)).rejects.toThrow(
      /pushHandlers\(\)/
    );
  });
});

describe("the push jobs", () => {
  const send = vi.fn<PushRunner["send"]>();
  const receipts = vi.fn<PushRunner["receipts"]>();

  beforeEach(() => {
    send.mockReset().mockResolvedValue();
    receipts.mockReset().mockResolvedValue();
    setPushRunner({ receipts, send });
  });

  it("hand a checked payload to their own half of the runner", async () => {
    await pushSendJob().run(await pushSendJob().parse(SEND), ctx);
    await pushReceiptsJob().run(await pushReceiptsJob().parse(RECEIPTS), ctx);

    expect(send).toHaveBeenCalledExactlyOnceWith(SEND);
    expect(receipts).toHaveBeenCalledExactlyOnceWith(RECEIPTS);
  });

  it("refuse a payload with no user or no time", async () => {
    await expect(
      pushSendJob().parse({ ...SEND, userId: "" })
    ).rejects.toMatchObject({ code: "invalid_job" });
    await expect(
      pushReceiptsJob().parse({ ...RECEIPTS, sentAt: "today" })
    ).rejects.toMatchObject({ code: "invalid_job" });
  });

  it("pass on what the runner throws, so the queue can retry", async () => {
    const error = new Error("vendor down");
    send.mockRejectedValue(error);

    await expect(pushSendJob().run(SEND, ctx)).rejects.toBe(error);
  });
});
