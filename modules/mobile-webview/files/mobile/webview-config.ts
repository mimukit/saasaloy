import type { ExpoConfig } from "expo/config";
import { withAndroidManifest } from "expo/config-plugins";
import { withCaptureQueries } from "./capture-queries";

// The WebView part of the Expo config, applied as a `mobile.expoConfig` row. Expo evaluates it
// in plain Node.

/** The `mobile.expoConfig` step. It changes the native project, so it needs a new build. */
export function webviewExpoConfig(): (config: ExpoConfig) => ExpoConfig {
  return (config) =>
    withAndroidManifest(config, (build) => ({
      ...build,
      modResults: withCaptureQueries(build.modResults),
    }));
}
