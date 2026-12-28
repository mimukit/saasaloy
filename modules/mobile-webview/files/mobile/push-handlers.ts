import { config } from "@repo/config";
import { readPushDevice, takeLink } from "@repo/validators/mobile-webview-push";
import type { PushDeviceInput } from "@repo/validators/push";
import { Platform } from "react-native";
import { pushRegistrar } from "@mobile/lib/push";
import { handleBridgeCall } from "./bridge";
import type { BridgeHandler } from "./bridge";
import { links } from "./links";
import { pageSession } from "./page-session";

// The push half of the bridge, two `mobileWebview.handlers` rows. Only with `push`, and only
// while the page holds the session. With the native session the app registers the phone
// itself, and a sign-in on the page must not take that registration over.

const PAGE_HOLDS_SESSION = config["mobile-webview"].session === "web";

/** Names this phone for the page, which registers it with its own session. */
export function pushDeviceHandler(): BridgeHandler | null {
  if (!PAGE_HOLDS_SESSION) {
    return null;
  }
  const platform: PushDeviceInput["platform"] =
    Platform.OS === "ios" ? "ios" : "android";
  return handleBridgeCall(readPushDevice, async () => {
    const claim = await pushRegistrar.claim();
    return { device: claim && { ...claim, platform } };
  });
}

/** Hands the page what a tapped push opens. */
export function pushLinkHandler(): BridgeHandler | null {
  return PAGE_HOLDS_SESSION
    ? handleBridgeCall(takeLink, () => ({
        link: links.take(pageSession.get()),
      }))
    : null;
}
