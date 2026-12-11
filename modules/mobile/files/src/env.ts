import { createEnv } from "@repo/env";
import { z } from "@repo/env/zod";

// The mobile app's typed environment. Every value the app bundle carries passes through
// here, and nothing else does.
//
// Expo inlines `process.env.EXPO_PUBLIC_X` at bundle time for a literal member expression
// only, so `runtimeEnvStrict` names each key by hand. A spread or a computed key bundles
// as `undefined`.
//
// The key sits under `shared` because `client` keys must start with `PUBLIC_`, and Expo
// exposes only the `EXPO_PUBLIC_` prefix. `isServer: false` still keeps server keys out.

export const mobileEnv = createEnv({
  /** No module adds a preset here, so a preset of your own goes in this array by hand. */
  extends: [],
  shared: {
    EXPO_PUBLIC_API_URL: z
      .url()
      .describe(
        "Origin the mobile app calls for api and auth requests, e.g. https://api.x.com. In dev, the api on this machine's tailnet address."
      ),
  },
  runtimeEnvStrict: {
    EXPO_PUBLIC_API_URL: process.env.EXPO_PUBLIC_API_URL,
  },
  isServer: false,
});
