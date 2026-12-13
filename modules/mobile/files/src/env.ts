import { createEnv } from "@repo/env";
import { mobileAppPreset } from "@mobile/env-preset";

// The mobile app's typed environment. Every value the app bundle carries passes through
// here, and nothing else does.
//
// Expo inlines `process.env.EXPO_PUBLIC_X` at bundle time for a literal member expression
// only, so `runtimeEnvStrict` names each key by hand. A spread or a computed key bundles
// as `undefined`.
//
// The key sits under `shared` because `client` keys must start with `PUBLIC_`, and Expo
// exposes only the `EXPO_PUBLIC_` prefix. `isServer: false` still keeps server keys out.
// It is passed as `shared` rather than through `extends`, which types a preset's keys as
// `unknown`.

export const mobileEnv = createEnv({
  /** No module adds a preset here, so a preset of your own goes in this array by hand. */
  extends: [],
  shared: mobileAppPreset.shared,
  runtimeEnvStrict: {
    EXPO_PUBLIC_API_URL: process.env.EXPO_PUBLIC_API_URL,
  },
  isServer: false,
});
