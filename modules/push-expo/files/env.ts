import { definePreset } from "@repo/env";
import { z } from "@repo/env/zod";

/** The environment keys the Expo push provider reads. */
export const expoPushEnvPreset = definePreset({
  module: "push-expo",
  server: {
    EXPO_ACCESS_TOKEN: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Expo access token, sent as a Bearer header. Needed once enhanced push security is on in the Expo dashboard."
      ),
    EXPO_PUSH_URL: z
      .url()
      .default("https://exp.host")
      .describe("Origin of the Expo Push Service. Only a test host needs it."),
  },
});

export function expoPushEnv() {
  return expoPushEnvPreset;
}
