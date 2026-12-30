import { createEnv } from "@repo/env";
import { mobileWebviewPreset } from "./env-preset";

// Expo inlines `process.env.EXPO_PUBLIC_X` for a literal member expression only, so the key is
// named by hand, as in `src/env.ts`.
const webEnv = createEnv({
  extends: [],
  shared: mobileWebviewPreset.shared,
  runtimeEnvStrict: {
    EXPO_PUBLIC_APP_URL: process.env.EXPO_PUBLIC_APP_URL,
  },
  isServer: false,
});

/** The origin of `apps/app`, with no path. The bridge listens to this origin alone. */
export const webOrigin = new URL(webEnv().EXPO_PUBLIC_APP_URL).origin;
