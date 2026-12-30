import { definePreset } from "@repo/env";
import { z } from "@repo/env/zod";

/** The app bundle's key. `./web-env.ts` validates it. */
export const mobileWebviewPreset = definePreset({
  module: "mobile-webview",
  shared: {
    EXPO_PUBLIC_APP_URL: z
      .url()
      .describe(
        "Origin of apps/app that the mobile app shows in its WebView, e.g. https://app.x.com. In dev, the app on this machine's tailnet address."
      ),
  },
});
