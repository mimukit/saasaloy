import { readPushDevice, takeLink } from "@repo/validators/mobile-webview-push";
import type { PushDeviceInput } from "@repo/validators/push";
import { Platform } from "react-native";
import { pushRegistrar } from "@mobile/lib/push";
import { handleBridgeCall } from "./bridge";
import type { BridgeHandler } from "./bridge";
import { links } from "./links";
import { pageSession } from "./page-session";

// The push half of the bridge, two `mobileWebview.handlers` rows. Only with `push`.

/** Names this phone for the page, which registers it with its own session. */
export function pushDeviceHandler(): BridgeHandler {
  const platform: PushDeviceInput["platform"] =
    Platform.OS === "ios" ? "ios" : "android";
  return handleBridgeCall(readPushDevice, async () => {
    const claim = await pushRegistrar.claim();
    return { device: claim && { ...claim, platform } };
  });
}

/** Hands the page what a tapped push opens. */
export function pushLinkHandler(): BridgeHandler {
  return handleBridgeCall(takeLink, () => ({
    link: links.take(pageSession.get()),
  }));
}
