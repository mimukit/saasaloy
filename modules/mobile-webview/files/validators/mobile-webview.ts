import { z } from "zod";

// What a page of `apps/app` and the mobile app say to each other through the WebView,
// imported as `@repo/validators/mobile-webview`. Both ends import this file, so a call's
// name, input and output have one definition.

/** The `window` event the mobile app raises in the page. Its `detail` is JSON text. */
export const BRIDGE_EVENT = "saasaloy:native";

/** One thing a page can ask the mobile app to do. */
export interface BridgeCall<
  Input extends z.ZodType = z.ZodType,
  Output extends z.ZodType = z.ZodType,
> {
  /** Unique in the app, such as `scanner.open`. */
  name: string;
  input: Input;
  output: Output;
}

/**
 * Declare a call once, in a file both apps import:
 *
 *   export const openScanner = defineBridgeCall({
 *     name: "scanner.open",
 *     input: z.object({ prompt: z.string() }),
 *     output: z.object({ code: z.string() }),
 *   });
 */
export function defineBridgeCall<
  Input extends z.ZodType,
  Output extends z.ZodType,
>(call: BridgeCall<Input, Output>): BridgeCall<Input, Output> {
  return call;
}

/** Page to app. `hello` asks for the token, and every `call` carries it. */
export const pageMessage = z.discriminatedUnion("type", [
  z.object({ id: z.string().min(1), type: z.literal("hello") }),
  z.object({
    id: z.string().min(1),
    input: z.unknown(),
    name: z.string().min(1),
    token: z.string().min(1),
    type: z.literal("call"),
  }),
]);
export type PageMessage = z.infer<typeof pageMessage>;

/**
 * App to page. Each one answers the page message with the same `id`, except `event`: it says
 * that something waits in the app, and carries nothing.
 */
export const appMessage = z.discriminatedUnion("type", [
  z.object({
    /** The names of the calls this installed app can answer. */
    handlers: z.array(z.string()),
    id: z.string(),
    token: z.string(),
    type: z.literal("welcome"),
  }),
  z.object({ id: z.string(), output: z.unknown(), type: z.literal("answer") }),
  z.object({ name: z.string().min(1), type: z.literal("event") }),
  z.object({
    /** `unknown_handler`, `invalid_input`, `failed`, or a code the handler chose. */
    code: z.string(),
    id: z.string(),
    message: z.string(),
    type: z.literal("failure"),
  }),
]);
export type AppMessage = z.infer<typeof appMessage>;

/**
 * Tell the app who is signed in on the page: the user's id, or `null`. The id is all that
 * crosses. The cookie stays in the WebView.
 */
export const reportSession = defineBridgeCall({
  input: z.strictObject({ userId: z.string().min(1).nullable() }),
  name: "session.report",
  output: z.object({}),
});

/**
 * Ask Android for the camera before a page opens `<input type="file" capture>`. Needed only
 * when the app's manifest declares `CAMERA`: the input then does nothing until it is granted.
 */
export const requestCamera = defineBridgeCall({
  input: z.object({}),
  name: "camera.request",
  output: z.object({ granted: z.boolean() }),
});
