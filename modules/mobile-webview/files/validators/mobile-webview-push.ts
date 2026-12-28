import { z } from "zod";
import { defineBridgeCall } from "./mobile-webview";
import { pushDeviceInput } from "./push";

// The push calls of the WebView bridge. The page holds the session, so it registers the phone
// and opens what a tapped push names; the app knows the phone and the tap.

/** Raised in the page when a link waits for `takeLink`. */
export const LINK_EVENT = "link";

/**
 * What `POST /push/devices` takes for this phone. The first call asks the person for the
 * permission. `null` when they refused, or the phone has no push token.
 */
export const readPushDevice = defineBridgeCall({
  input: z.object({}),
  name: "push.device",
  output: z.object({ device: pushDeviceInput.nullable() }),
});

/** The link of the last tapped push, once, for the person signed in on the page. */
export const takeLink = defineBridgeCall({
  input: z.object({}),
  name: "push.link",
  output: z.object({
    link: z
      .object({ notificationId: z.string().nullable(), path: z.string() })
      .nullable(),
  }),
});
