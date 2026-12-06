import { definePreset } from "@repo/env";
import { z } from "@repo/env/zod";

/** The environment keys the White Info BD sms provider reads. */
export const whiteinfobdEnvPreset = definePreset({
  module: "sms-whiteinfobd",
  server: {
    WHITEINFOBD_API_KEY: z
      .string()
      .min(1)
      .optional()
      .describe(
        "White Info BD API key, from the dashboard's API settings. The caller's IP must also be whitelisted."
      ),
    WHITEINFOBD_API_URL: z
      .url()
      .default("https://sms.whiteinfobd.com")
      .describe(
        "Base URL of the White Info BD gateway, without a trailing path. Only a white-label host or a fixed-IP relay needs it."
      ),
  },
  // Required only while SMS_PROVIDER is whiteinfobd, so a project can keep this provider
  // installed and run on another one with the key blank.
  requiredWhen: {
    WHITEINFOBD_API_KEY: { key: "SMS_PROVIDER", is: "whiteinfobd" },
  },
});

export function whiteinfobdEnv() {
  return whiteinfobdEnvPreset;
}
