import "./node-ts-resolve.ts";
import type { ConfigContext, ExpoConfig } from "expo/config";
import { config } from "@repo/config";
import { appVariant, variantIdentity } from "./src/lib/app-variant.ts";

// The Expo config. Expo evaluates it in plain Node, so `./node-ts-resolve.ts` is imported
// first: it lets Node load `@repo/config`, whose files import each other with no extension.
//
// The app's identity comes from `config.mobile` (set it in
// `packages/config/src/project.ts`), and `APP_VARIANT` picks the build: EAS sets it per
// build profile, so the development, preview and production builds install side by side.
//
// `version` is the version people read in the store. The build number each store upload
// needs is not here: EAS keeps it and raises it per build.

export default function appConfig({ config: base }: ConfigContext): ExpoConfig {
  const identity = variantIdentity(
    config.mobile,
    appVariant(process.env.APP_VARIANT)
  );
  return {
    ...base,
    name: identity.name,
    slug: config.mobile.slug,
    scheme: identity.scheme,
    version: "1.0.0",
    orientation: "portrait",
    userInterfaceStyle: "automatic",
    android: { package: identity.androidPackage },
    ios: { bundleIdentifier: identity.iosBundleIdentifier },
    plugins: ["expo-router", "expo-secure-store"],
  };
}
