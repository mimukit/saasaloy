import { BRIDGE_EVENT, pageMessage } from "@repo/validators/mobile-webview";
import type { AppMessage, BridgeCall } from "@repo/validators/mobile-webview";
import type { z } from "zod";
import { isOrigin } from "./navigation";

// The app's end of the bridge: which page messages count, and what the app answers.
//
// react-native-webview does not say which frame sent a message. On Android it drops the
// main-frame flag, and in a WebView too old for web message listeners it reports the top
// page's address for an iframe of another site. So the origin alone proves nothing, and a
// call also needs a token. The token goes out only through `replyScript`, which runs in the
// main frame and checks the page's origin first, so no other frame and no other site ever
// holds it.
//
// It imports nothing from React Native, so a test loads it as it is.

/** One call the app answers. Make it with `handleBridgeCall`. */
export interface BridgeHandler {
  name: string;
  run: (input: unknown) => Promise<unknown>;
}

/** Throw it from a handler to give the page a code it can act on. */
export class BridgeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "BridgeError";
    this.code = code;
  }
}

/**
 * Answer one call. `run` gets the checked input, and its result is checked before it goes to
 * the page.
 */
export function handleBridgeCall<
  Input extends z.ZodType,
  Output extends z.ZodType,
>(
  call: BridgeCall<Input, Output>,
  run: (input: z.output<Input>) => z.input<Output> | Promise<z.input<Output>>
): BridgeHandler {
  return {
    name: call.name,
    run: async (input) => {
      const parsed = call.input.safeParse(input);
      if (!parsed.success) {
        throw new BridgeError(
          "invalid_input",
          `The input of "${call.name}" is not valid.`
        );
      }
      return call.output.parse(await run(parsed.data));
    },
  };
}

export interface BridgeOptions {
  /** The one origin the app listens to. */
  origin: string;
  /** Random, and new for each WebView. */
  token: string;
  /** A `null` row is a call this app does not offer. */
  handlers: readonly (BridgeHandler | null)[];
}

export interface Bridge {
  /**
   * Take one `onMessage` event, and give the answer for `replyScript`. `null` for a message
   * it cannot trust. Never throws.
   */
  receive: (event: { data: string; url: string }) => Promise<AppMessage | null>;
}

/** Two handlers with one name throw here, when the app starts. */
export function createBridge(options: BridgeOptions): Bridge {
  const handlers = new Map<string, BridgeHandler>();
  for (const handler of options.handlers.filter((row) => row !== null)) {
    if (handlers.has(handler.name)) {
      throw new Error(
        `createBridge: two handlers share the name "${handler.name}".`
      );
    }
    handlers.set(handler.name, handler);
  }

  async function answer(
    id: string,
    name: string,
    input: unknown
  ): Promise<AppMessage> {
    const handler = handlers.get(name);
    if (!handler) {
      return {
        code: "unknown_handler",
        id,
        message: `This version of the app has no "${name}".`,
        type: "failure",
      };
    }
    try {
      return { id, output: await handler.run(input), type: "answer" };
    } catch (error) {
      return error instanceof BridgeError
        ? { code: error.code, id, message: error.message, type: "failure" }
        : {
            code: "failed",
            id,
            message: `The app could not finish "${name}".`,
            type: "failure",
          };
    }
  }

  return {
    receive: async ({ data, url }) => {
      if (!isOrigin(url, options.origin)) {
        return null;
      }
      const parsed = pageMessage.safeParse(parseJson(data));
      if (!parsed.success) {
        return null;
      }
      const message = parsed.data;
      if (message.type === "hello") {
        return {
          handlers: [...handlers.keys()],
          id: message.id,
          token: options.token,
          type: "welcome",
        };
      }
      return message.token === options.token
        ? answer(message.id, message.name, message.input)
        : null;
    },
  };
}

/**
 * The script that hands `message` to the page. `injectJavaScript` runs it in the main frame,
 * and it does nothing when that frame has moved to another origin.
 */
export function replyScript(origin: string, message: AppMessage): string {
  const detail = JSON.stringify(JSON.stringify(message));
  return `if (window.location.origin === ${JSON.stringify(origin)}) { window.dispatchEvent(new CustomEvent(${JSON.stringify(BRIDGE_EVENT)}, { detail: ${detail} })); } true;`;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
