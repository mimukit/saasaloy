import { definePreset } from "@repo/env";
import { z } from "@repo/env/zod";

/** The environment keys the Bulk SMS Dhaka sms provider reads. */
export const bulksmsdhakaEnvPreset = definePreset({
  module: "sms-bulksmsdhaka",
  server: {
    BULKSMSDHAKA_API_KEY: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Bulk SMS Dhaka API key, from the dashboard's developer settings. Sent as a Bearer header."
      ),
    BULKSMSDHAKA_API_URL: z
      .url()
      .default("https://bulksmsdhaka.net")
      .describe(
        "Base URL of the Bulk SMS Dhaka gateway, host only. Only a test host or a fixed-IP relay needs it."
      ),
  },
  // Required only while SMS_PROVIDER is bulksmsdhaka, so a project can keep this provider
  // installed and run on another one with the key blank.
  requiredWhen: {
    BULKSMSDHAKA_API_KEY: { key: "SMS_PROVIDER", is: "bulksmsdhaka" },
  },
});

export function bulksmsdhakaEnv() {
  return bulksmsdhakaEnvPreset;
}
