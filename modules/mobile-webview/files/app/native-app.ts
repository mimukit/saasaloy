import { randomId } from "@repo/ui/lib/random-id";
import { BRIDGE_EVENT, appMessage } from "@repo/validators/mobile-webview";
import type {
  AppMessage,
  BridgeCall,
  PageMessage,
} from "@repo/validators/mobile-webview";
import type { z } from "zod";

// The page's end of the bridge. In a browser `isInApp()` answers false and the page works as
// it always does; inside the mobile app a page asks the phone to do something:
//
//   if (await nativeApp.has(openScanner)) {
//     const { code } = await nativeApp.call(openScanner, { prompt: "Scan the label" });
//   }
//
// Ask `has` first. A deploy reaches this page at once, and an installed app can be older and
// not know the call yet.

/** The part of `window` the bridge needs. */
export interface BridgeWindow {
  /** The object react-native-webview adds. Any app that uses the library adds it. */
  ReactNativeWebView?: { postMessage: (text: string) => void };
  addEventListener: (type: string, listener: (event: Event) => void) => void;
}

/** A call the app did not finish. `code` says why, such as `unknown_handler`. */
export class NativeCallError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "NativeCallError";
    this.code = code;
  }
}

export interface NativeApp {
  /** Whether this page runs inside this project's mobile app. */
  isInApp: () => Promise<boolean>;
  /** Whether the installed app can answer `call`. */
  has: (call: BridgeCall) => Promise<boolean>;
  /** Ask the app, and wait for the answer. Throws `NativeCallError`. */
  call: <Input extends z.ZodType, Output extends z.ZodType>(
    call: BridgeCall<Input, Output>,
    input: z.input<Input>
  ) => Promise<z.output<Output>>;
  /** Hear an event of the app, such as `link`. Returns the way to stop. */
  on: (event: string, listener: () => void) => () => void;
}

type Welcome = Extract<AppMessage, { type: "welcome" }>;

/** How long another app, which never answers, may keep `isInApp()` waiting. */
const HELLO_TIMEOUT_MS = 3000;

export function createNativeApp(
  target: BridgeWindow | undefined,
  helloTimeoutMs = HELLO_TIMEOUT_MS
): NativeApp {
  const waiting = new Map<string, (message: AppMessage) => void>();
  const listeners = new Map<string, Set<() => void>>();
  let listening = false;
  let welcome: Promise<Welcome | null> | null = null;

  function listen(page: BridgeWindow): void {
    if (listening) {
      return;
    }
    listening = true;
    page.addEventListener(BRIDGE_EVENT, (event) => {
      const message = parseAppMessage((event as CustomEvent<unknown>).detail);
      if (message?.type === "event") {
        for (const listener of listeners.get(message.name) ?? []) {
          listener();
        }
      } else if (message) {
        waiting.get(message.id)?.(message);
        waiting.delete(message.id);
      }
    });
  }

  /** Send one message. `null` when no answer came within `timeoutMs`; by default it waits. */
  function send(
    page: BridgeWindow,
    message: PageMessage,
    timeoutMs?: number
  ): Promise<AppMessage | null> {
    listen(page);
    // oxlint-disable-next-line promise/avoid-new -- the answer arrives as a window event
    return new Promise((resolve) => {
      waiting.set(message.id, resolve);
      if (timeoutMs !== undefined) {
        setTimeout(() => {
          waiting.delete(message.id);
          resolve(null);
        }, timeoutMs);
      }
      page.ReactNativeWebView?.postMessage(JSON.stringify(message));
    });
  }

  async function hello(page: BridgeWindow): Promise<Welcome | null> {
    const answer = await send(
      page,
      { id: randomId(), type: "hello" },
      helloTimeoutMs
    );
    return answer?.type === "welcome" ? answer : null;
  }

  async function connect(): Promise<Welcome | null> {
    if (!target?.ReactNativeWebView) {
      return null;
    }
    welcome ??= hello(target);
    const answer = await welcome;
    if (!answer) {
      // Not remembered, so a slow first answer does not switch the bridge off for good.
      welcome = null;
    }
    return answer;
  }

  return {
    call: async (call, input) => {
      const app = await connect();
      if (!app || !target) {
        throw new NativeCallError(
          "not_in_app",
          "This page does not run inside the mobile app."
        );
      }
      const answer = await send(target, {
        id: randomId(),
        input,
        name: call.name,
        token: app.token,
        type: "call",
      });
      if (answer?.type === "failure") {
        throw new NativeCallError(answer.code, answer.message);
      }
      const output = call.output.safeParse(
        answer?.type === "answer" ? answer.output : undefined
      );
      if (!output.success) {
        throw new NativeCallError(
          "invalid_output",
          `The app's answer to "${call.name}" is not valid.`
        );
      }
      return output.data;
    },
    has: async (call) => {
      const app = await connect();
      return app?.handlers.includes(call.name) ?? false;
    },
    isInApp: async () => (await connect()) !== null,
    on: (event, listener) => {
      if (target?.ReactNativeWebView) {
        listen(target);
      }
      const heard = listeners.get(event) ?? new Set();
      listeners.set(event, heard.add(listener));
      return () => {
        heard.delete(listener);
      };
    },
  };
}

function parseAppMessage(detail: unknown): AppMessage | null {
  if (typeof detail !== "string") {
    return null;
  }
  try {
    return appMessage.safeParse(JSON.parse(detail)).data ?? null;
  } catch {
    return null;
  }
}

/** This page's bridge. */
export const nativeApp = createNativeApp(
  typeof window === "undefined" ? undefined : (window as BridgeWindow)
);
