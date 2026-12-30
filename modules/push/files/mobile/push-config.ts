import { existsSync } from "node:fs";
import type { ExpoConfig } from "expo/config";

// The push part of the Expo config, applied as a `mobile.expoConfig` row. Expo evaluates it
// in plain Node with `apps/mobile` as the working directory.

/** Where the Firebase file goes. It holds ids and a restricted key, so it is committed. */
export const GOOGLE_SERVICES_FILE = "./google-services.json";

/**
 * Add the `expo-notifications` config plugin, and the Firebase file when it is there. Android
 * gives no push token to a build made without that file.
 */
export function pushExpoConfig(
  hasFile: (path: string) => boolean = existsSync
): (config: ExpoConfig) => ExpoConfig {
  return (config) => ({
    ...config,
    plugins: [...(config.plugins ?? []), "expo-notifications"],
    ...(hasFile(GOOGLE_SERVICES_FILE)
      ? {
          android: {
            ...config.android,
            googleServicesFile: GOOGLE_SERVICES_FILE,
          },
        }
      : {}),
  });
}
