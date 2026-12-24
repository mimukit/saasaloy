import { expo } from "@better-auth/expo";
import type { BetterAuthPlugin } from "better-auth";
import { config } from "@repo/config";

// Better Auth's Expo plugin, on the client instance only. A native app has no browser
// origin, so the Expo client sends `expo-origin: <scheme>://` and `expo()` copies it into
// `origin`. The origin check then needs the app scheme in `trustedOrigins`.
//
// `expo()` trusts `exp://` only when `NODE_ENV` is `development`, which a Worker never
// sets, so the scheme comes from here. Better Auth merges the `trustedOrigins` an `init()`
// returns with the instance's own (`runPluginInit`, better-auth 1.7.32).

export function mobileAuth(): BetterAuthPlugin {
  return {
    ...expo(),
    init: () => ({
      options: { trustedOrigins: [`${config.mobile.scheme}://`] },
    }),
  };
}
