import type { ExpoConfig } from "expo/config";
import { describe, expect, it } from "vitest";
import { GOOGLE_SERVICES_FILE, pushExpoConfig } from "./push-config";

const BASE: ExpoConfig = {
  android: { package: "com.acme.app" },
  name: "Acme",
  plugins: ["expo-router"],
  slug: "acme",
};

describe(pushExpoConfig, () => {
  it("adds the plugin after the ones that are there", () => {
    const config = pushExpoConfig(() => false)(BASE);

    expect(config.plugins).toStrictEqual(["expo-router", "expo-notifications"]);
    expect(config.android).toStrictEqual({ package: "com.acme.app" });
  });

  it("names the Firebase file only when it is there", () => {
    const config = pushExpoConfig((path) => path === GOOGLE_SERVICES_FILE)(
      BASE
    );

    expect(config.android).toStrictEqual({
      googleServicesFile: "./google-services.json",
      package: "com.acme.app",
    });
  });
});
