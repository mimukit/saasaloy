import { definePreset } from "@repo/env";
import { z } from "@repo/env/zod";

// The api key the `mobile` module adds. `GET /mobile/version` answers with it, and an
// installed app with a lower native build number shows its "update required" screen.

export const mobilePreset = definePreset({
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

/** The preset `apps/api/src/env.ts` folds in through its generated table. */
export function mobileEnv() {
  return mobilePreset;
}
