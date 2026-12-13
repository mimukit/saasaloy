import { definePreset } from "@repo/env";
import { z } from "@repo/env/zod";

// The keys the `mobile` module adds, one preset for each service that reads them. The
// module writes this file twice, to `apps/api/src/env/mobile.ts` and
// `apps/mobile/src/env-preset.ts`, so neither workspace imports the other.

/** The api's key. `GET /mobile/version` answers with it. */
export const mobileApiPreset = definePreset({
  module: "mobile",
  server: {
    MOBILE_MIN_BUILD: z.coerce
      .number()
      .int()
      .nonnegative()
      .default(0)
      .describe(
        "Lowest native build number of the mobile app that may still use the api. 0 lets every build through."
      ),
  },
});

/** The app bundle's key. `apps/mobile/src/env.ts` validates it. */
export const mobileAppPreset = definePreset({
  module: "mobile",
  shared: {
    EXPO_PUBLIC_API_URL: z
      .url()
      .describe(
        "Origin the mobile app calls for api and auth requests, e.g. https://api.x.com. In dev, the api on this machine's tailnet address."
      ),
  },
});

/** The preset `apps/api/src/env.ts` folds in through its generated table. */
export function mobileEnv() {
  return mobileApiPreset;
}
