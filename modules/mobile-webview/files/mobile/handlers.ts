import { reportSession, requestCamera } from "@repo/validators/mobile-webview";
import { PermissionsAndroid, Platform } from "react-native";
import { handleBridgeCall } from "./bridge";
import type { BridgeHandler } from "./bridge";
import { mobileWebviewHandlers } from "./handlers.generated";
import { pageSession } from "./page-session";
import { projectHandlers } from "./project-handlers";

// Every call a page can make: the ones this module ships, the ones of the installed modules
// (`./handlers.generated.ts`, which the CLI writes from `mobileWebview.handlers` rows), and
// the project's own from `./project-handlers.ts`.

const camera = handleBridgeCall(requestCamera, async () => {
  if (Platform.OS !== "android") {
    // iOS asks by itself when the file input opens the camera.
    return { granted: true };
  }
  const result = await PermissionsAndroid.request("android.permission.CAMERA");
  return { granted: result === "granted" };
});

const session = handleBridgeCall(reportSession, async ({ userId }) => {
  await pageSession.report(userId);
  return {};
});

export const bridgeHandlers: readonly (BridgeHandler | null)[] = [
  camera,
  session,
  ...mobileWebviewHandlers,
  ...projectHandlers,
];
