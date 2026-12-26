import type { ExpoConfig } from "expo/config";
import { describe, expect, it } from "vitest";
import { easExpoConfig, easProjectId } from "./eas-config";

const BASE: ExpoConfig = { name: "Acme", slug: "acme" };

const LINKED: ExpoConfig = {
  ...BASE,
  extra: { eas: { projectId: "0f8a6c1e-1111-4222-8333-444455556666" } },
};

describe(easProjectId, () => {
  it("reads the id eas init writes", () => {
    expect(easProjectId(LINKED)).toBe("0f8a6c1e-1111-4222-8333-444455556666");
  });

  it("is undefined before eas init", () => {
    expect(easProjectId(BASE)).toBeUndefined();
    expect(easProjectId({ ...BASE, extra: { eas: {} } })).toBeUndefined();
    expect(
      easProjectId({ ...BASE, extra: { eas: { projectId: "" } } })
    ).toBeUndefined();
  });
});

describe(easExpoConfig, () => {
  it("sets the fingerprint runtime version and the update URL", () => {
    const config = easExpoConfig()(LINKED);

    expect(config.runtimeVersion).toStrictEqual({ policy: "fingerprint" });
    expect(config.updates?.url).toBe(
      "https://u.expo.dev/0f8a6c1e-1111-4222-8333-444455556666"
    );
    expect(config.name).toBe("Acme");
  });

  it("keeps the other update settings", () => {
    const config = easExpoConfig()({
      ...LINKED,
      updates: { fallbackToCacheTimeout: 0 },
    });

    expect(config.updates?.fallbackToCacheTimeout).toBe(0);
  });

  it("sets no update URL before eas init", () => {
    const config = easExpoConfig()(BASE);

    expect(config.runtimeVersion).toStrictEqual({ policy: "fingerprint" });
    expect(config.updates).toBeUndefined();
  });
});
