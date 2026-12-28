import {
  BRIDGE_EVENT,
  defineBridgeCall,
  pageMessage,
} from "@repo/validators/mobile-webview";
import type { AppMessage, PageMessage } from "@repo/validators/mobile-webview";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createNativeApp } from "./native-app";
import type { BridgeWindow } from "./native-app";

const double = defineBridgeCall({
  input: z.object({ value: z.number() }),
  name: "math.double",
  output: z.object({ value: z.number() }),
});

/** A page whose app answers each message with `reply`. */
function pageWith(reply: (message: PageMessage) => AppMessage | null) {
  const sent: PageMessage[] = [];
  const page = new EventTarget() as EventTarget & BridgeWindow;
  page.ReactNativeWebView = {
    postMessage: (text) => {
      const message = pageMessage.parse(JSON.parse(text));
      sent.push(message);
      const answer = reply(message);
      if (answer) {
        page.dispatchEvent(
          new CustomEvent(BRIDGE_EVENT, { detail: JSON.stringify(answer) })
        );
      }
    },
  };
  return { page, sent };
}

const welcome = (id: string): AppMessage => ({
  handlers: ["math.double"],
  id,
  token: "t",
  type: "welcome",
});

describe(createNativeApp, () => {
  it("is not in the app in a browser", async () => {
    const app = createNativeApp(
      new EventTarget() as EventTarget & BridgeWindow
    );

    await expect(app.isInApp()).resolves.toBe(false);
    await expect(app.has(double)).resolves.toBe(false);
    await expect(app.call(double, { value: 2 })).rejects.toMatchObject({
      code: "not_in_app",
    });
  });

  it("is not in the app inside another app's WebView", async () => {
    const { page } = pageWith(() => null);

    await expect(createNativeApp(page, 5).isInApp()).resolves.toBe(false);
  });

  it("calls a handler with the token from the welcome", async () => {
    const { page, sent } = pageWith((message) =>
      message.type === "hello"
        ? welcome(message.id)
        : { id: message.id, output: { value: 4 }, type: "answer" }
    );
    const app = createNativeApp(page);

    await expect(app.has(double)).resolves.toBe(true);
    await expect(app.call(double, { value: 2 })).resolves.toStrictEqual({
      value: 4,
    });
    expect(sent.map(({ type }) => type)).toStrictEqual(["hello", "call"]);
    expect(sent[1]).toMatchObject({ input: { value: 2 }, token: "t" });
  });

  it("says when the installed app is too old for a call", async () => {
    const { page } = pageWith((message) => welcome(message.id));

    await expect(
      createNativeApp(page).has({ ...double, name: "scanner.open" })
    ).resolves.toBe(false);
  });

  it("throws the code of a failure", async () => {
    const { page } = pageWith((message) =>
      message.type === "hello"
        ? welcome(message.id)
        : { code: "failed", id: message.id, message: "No.", type: "failure" }
    );

    await expect(
      createNativeApp(page).call(double, { value: 2 })
    ).rejects.toMatchObject({ code: "failed", message: "No." });
  });

  it("refuses an answer that does not fit the call", async () => {
    const { page } = pageWith((message) =>
      message.type === "hello"
        ? welcome(message.id)
        : { id: message.id, output: { value: "4" }, type: "answer" }
    );

    await expect(
      createNativeApp(page).call(double, { value: 2 })
    ).rejects.toMatchObject({ code: "invalid_output" });
  });

  it("tells its listeners about an event until they stop", () => {
    const { page } = pageWith(() => null);
    const heard: string[] = [];
    const app = createNativeApp(page);
    const stop = app.on("link", () => heard.push("link"));
    app.on("other", () => heard.push("other"));
    const raise = () =>
      page.dispatchEvent(
        new CustomEvent(BRIDGE_EVENT, {
          detail: JSON.stringify({ name: "link", type: "event" }),
        })
      );
    raise();
    stop();
    raise();

    expect(heard).toStrictEqual(["link"]);
  });
});
