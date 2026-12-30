import { runInNewContext } from "node:vm";
import { defineBridgeCall } from "@repo/validators/mobile-webview";
import type { AppMessage } from "@repo/validators/mobile-webview";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  BridgeError,
  createBridge,
  handleBridgeCall,
  replyScript,
} from "./bridge";

const origin = "https://app.x.com";
const url = `${origin}/orders`;
const token = "secret-token";

const double = defineBridgeCall({
  input: z.object({ value: z.number() }),
  name: "math.double",
  output: z.object({ value: z.number() }),
});

function setUp(
  run: (input: { value: number }) => { value: number } = ({ value }) => ({
    value: value * 2,
  })
) {
  const spy = vi.fn<typeof run>(run);
  const bridge = createBridge({
    handlers: [handleBridgeCall(double, spy)],
    origin,
    token,
  });
  const call = (change: object = {}, from = url) =>
    bridge.receive({
      data: JSON.stringify({
        id: "7",
        input: { value: 2 },
        name: "math.double",
        token,
        type: "call",
        ...change,
      }),
      url: from,
    });
  return { bridge, call, spy };
}

describe(createBridge, () => {
  it("answers hello with the token and the handler names", async () => {
    const { bridge } = setUp();
    const sent = await bridge.receive({
      data: '{"type":"hello","id":"1"}',
      url,
    });

    expect(sent).toStrictEqual({
      handlers: ["math.double"],
      id: "1",
      token,
      type: "welcome",
    });
  });

  it("answers a call with the token", async () => {
    const { call } = setUp();
    const sent = await call();

    expect(sent).toStrictEqual({
      id: "7",
      output: { value: 4 },
      type: "answer",
    });
  });

  it.each([
    ["no token", { token: undefined }, url],
    ["a wrong token", { token: "guess" }, url],
    ["another origin", {}, "https://evil.example/"],
    ["a lookalike origin", {}, "https://app.x.com.evil.example/"],
    ["a message type it does not know", { type: "eval" }, url],
  ])("ignores a call with %s", async (_reason, change, from) => {
    const { call, spy } = setUp();
    const sent = await call(change, from);

    expect(sent).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it("gives no token to another origin", async () => {
    const { bridge } = setUp();
    const sent = await bridge.receive({
      data: '{"type":"hello","id":"1"}',
      url: "https://evil.example/",
    });

    expect(sent).toBeNull();
  });

  it("ignores text that is not JSON", async () => {
    const { bridge } = setUp();
    const sent = await bridge.receive({ data: "{", url });

    expect(sent).toBeNull();
  });

  it("says so when the app has no such handler", async () => {
    const { call } = setUp();
    const sent = await call({ name: "scanner.open" });

    expect(sent).toMatchObject({
      code: "unknown_handler",
      id: "7",
      type: "failure",
    });
  });

  it("refuses an input that does not fit, before the handler runs", async () => {
    const { call, spy } = setUp();
    const sent = await call({ input: { value: "2" } });

    expect(sent).toMatchObject({ code: "invalid_input", type: "failure" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("passes on the code a handler chose", async () => {
    const { call } = setUp(() => {
      throw new BridgeError("permission_denied", "The person said no.");
    });
    const sent = await call();

    expect(sent).toMatchObject({
      code: "permission_denied",
      message: "The person said no.",
    });
  });

  it("hides the text of any other error", async () => {
    const { call } = setUp(() => {
      throw new Error("/data/user/0/secret");
    });
    const sent = await call();

    expect(sent).toMatchObject({ code: "failed", type: "failure" });
    expect(JSON.stringify(sent)).not.toContain("secret");
  });

  it("does not offer a handler that is null", async () => {
    const bridge = createBridge({ handlers: [null], origin, token });

    await expect(
      bridge.receive({ data: '{"type":"hello","id":"1"}', url })
    ).resolves.toMatchObject({ handlers: [] });
  });

  it("refuses two handlers with one name", () => {
    const handler = handleBridgeCall(double, ({ value }) => ({ value }));

    expect(() =>
      createBridge({
        handlers: [handler, handler],
        origin,
        token,
      })
    ).toThrow('two handlers share the name "math.double"');
  });
});

describe(replyScript, () => {
  const message: AppMessage = {
    id: "1",
    output: { text: '"); alert(1); ("\u2028</script>' },
    type: "answer",
  };

  /** Run the script as the page at `at` would, and collect what it dispatches. */
  function details(at: string): string[] {
    const seen: string[] = [];
    const page = {
      dispatchEvent: (event: { detail: string }) => seen.push(event.detail),
      location: { origin: at },
    };
    class PageEvent {
      readonly detail: string;
      constructor(_type: string, init: { detail: string }) {
        this.detail = init.detail;
      }
    }
    runInNewContext(replyScript(origin, message), {
      CustomEvent: PageEvent,
      window: page,
    });

    return seen;
  }

  it("hands the message over unchanged", () => {
    expect(details(origin).map((text) => JSON.parse(text))).toStrictEqual([
      message,
    ]);
  });

  it("does nothing on another origin", () => {
    expect(details("https://evil.example")).toStrictEqual([]);
  });
});
