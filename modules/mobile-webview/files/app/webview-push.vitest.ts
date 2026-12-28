import { readPushDevice, takeLink } from "@repo/validators/mobile-webview-push";
import type { BridgeCall } from "@repo/validators/mobile-webview";
import { describe, expect, it, vi } from "vitest";
import type { NativeApp } from "./native-app";
import { openPushLink, registerPhone } from "./webview-push";
import type { LinkActions } from "./webview-push";

/** An app that answers one call with `output`, or is no app at all. */
function appWith(call: BridgeCall, output: object | Error | null): NativeApp {
  return {
    call: () =>
      output instanceof Error
        ? Promise.reject(output)
        : Promise.resolve(output ?? {}),
    has: ({ name }: BridgeCall) =>
      Promise.resolve(output !== null && name === call.name),
    isInApp: () => Promise.resolve(output !== null),
    on: () => () => null,
  } as NativeApp;
}

const device = {
  id: "0b8f7a52-3a4c-4d0b-9f4e-0c8a4d1f2e3b",
  platform: "android",
  token: "ExponentPushToken[x]",
} as const;

describe(registerPhone, () => {
  it("registers the phone the app names", async () => {
    const register = vi.fn<() => Promise<void>>().mockResolvedValue();
    await registerPhone(appWith(readPushDevice, { device }), register);

    expect(register).toHaveBeenCalledExactlyOnceWith(device);
  });

  it.each([
    ["the person refused", { device: null }],
    ["the page runs in a browser", null],
    ["the app does not answer", new Error("failed")],
  ])("registers nothing when %s", async (_reason, output) => {
    const register = vi.fn<() => Promise<void>>().mockResolvedValue();
    await registerPhone(appWith(readPushDevice, output), register);

    expect(register).not.toHaveBeenCalled();
  });

  it("leaves a failed registration for the next load", async () => {
    await expect(
      registerPhone(appWith(readPushDevice, { device }), () =>
        Promise.reject(new Error("offline"))
      )
    ).resolves.toBeUndefined();
  });
});

describe(openPushLink, () => {
  async function tap(link: object | null) {
    const actions = {
      markRead: vi.fn<LinkActions["markRead"]>(),
      open: vi.fn<LinkActions["open"]>(),
    };
    await openPushLink(appWith(takeLink, { link }), actions);
    return actions;
  }

  it("opens the path and marks the notification read", async () => {
    const { markRead, open } = await tap({
      notificationId: "n1",
      path: "/orders/42?tab=items",
    });

    expect(open).toHaveBeenCalledExactlyOnceWith("/orders/42?tab=items");
    expect(markRead).toHaveBeenCalledExactlyOnceWith("n1");
  });

  it("opens a path that holds a space", async () => {
    const { open } = await tap({
      notificationId: "n1",
      path: "/search?q=red shoes",
    });

    expect(open).toHaveBeenCalledExactlyOnceWith("/search?q=red%20shoes");
  });

  it("opens a push that came from no notification", async () => {
    const { markRead, open } = await tap({
      notificationId: null,
      path: "/orders/42",
    });

    expect(open).toHaveBeenCalledOnce();
    expect(markRead).not.toHaveBeenCalled();
  });

  it.each([
    "https://evil.example/",
    "//evil.example/",
    "/\\evil.example",
    "/\t/evil.example",
    "javascript:alert(1)",
  ])("refuses %s", async (path) => {
    const { markRead, open } = await tap({ notificationId: "n1", path });

    expect(open).not.toHaveBeenCalled();
    expect(markRead).not.toHaveBeenCalled();
  });

  it("does nothing when no link waits", async () => {
    const { open } = await tap(null);

    expect(open).not.toHaveBeenCalled();
  });
});
