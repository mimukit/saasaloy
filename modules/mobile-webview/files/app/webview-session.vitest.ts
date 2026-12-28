import { setTimeout } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import type { NativeApp } from "./native-app";
import { createSessionReporter } from "./webview-session";

function appThatTakes(known: boolean) {
  const reported: unknown[] = [];
  const call = vi.fn<(call: unknown, input: unknown) => Promise<object>>(
    (_call, input) => {
      reported.push(input);
      return Promise.resolve({});
    }
  );
  const app: NativeApp = {
    call: call as NativeApp["call"],
    has: () => Promise.resolve(known),
    isInApp: () => Promise.resolve(known),
    on: () => () => null,
  };
  return { app, call, reported };
}

describe(createSessionReporter, () => {
  it("reports the id alone", async () => {
    const { app, reported } = appThatTakes(true);
    const report = createSessionReporter(app);
    await report("ana");
    await report(null);

    expect(reported).toStrictEqual([{ userId: "ana" }, { userId: null }]);
  });

  it("says nothing in a browser, or to an app that does not know the call", async () => {
    const { app, call } = appThatTakes(false);
    await createSessionReporter(app)("ana");

    expect(call).not.toHaveBeenCalled();
  });

  it("asks again when the app misses the first hello", async () => {
    const { app, reported } = appThatTakes(true);
    const has = vi
      .fn<NativeApp["has"]>()
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    await createSessionReporter({ ...app, has })("ana");

    expect(reported).toStrictEqual([{ userId: "ana" }]);
  });

  it("keeps the order when a report is slow, and goes on past one that fails", async () => {
    const { app, call, reported } = appThatTakes(true);
    call.mockImplementationOnce(async (_call, input) => {
      await setTimeout(5);
      reported.push(input);
      throw new Error("no answer");
    });
    const report = createSessionReporter(app);
    const first = report("ana");
    const second = report(null);

    await expect(first).rejects.toThrow("no answer");

    await second;

    expect(reported).toStrictEqual([{ userId: "ana" }, { userId: null }]);
  });
});
