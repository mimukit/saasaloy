import type { ExpoConfig } from "expo/config";

// The EAS part of the Expo config, applied as a `mobile.expoConfig` row.
//
// `eas init` writes the project id into `apps/mobile/app.json` as `extra.eas.projectId`.
// `app.config.ts` spreads that file, so the id arrives here with no edit to a TypeScript
// file, and the update URL is built from it.
//
// The `fingerprint` runtime version is a hash of the native project. An EAS Update then
// reaches only the installed builds whose native code matches the code it was made for.

/** The EAS Update host. A project id appended to it is that project's update URL. */
export const UPDATES_HOST = "https://u.expo.dev";

/** The EAS project id in a config, or `undefined` before `eas init` ran. */
export function easProjectId(config: ExpoConfig): string | undefined {
  const eas: unknown = config.extra?.eas;
  if (typeof eas !== "object" || eas === null || !("projectId" in eas)) {
    return undefined;
  }
  const { projectId } = eas;
  return typeof projectId === "string" && projectId !== ""
    ? projectId
    : undefined;
}

/** The `mobile.expoConfig` step: the runtime version policy and the update URL. */
export function easExpoConfig(): (config: ExpoConfig) => ExpoConfig {
  return (config) => {
    const projectId = easProjectId(config);
    return {
      ...config,
      runtimeVersion: { policy: "fingerprint" },
      ...(projectId === undefined
        ? {}
        : {
            updates: { ...config.updates, url: `${UPDATES_HOST}/${projectId}` },
          }),
    };
  };
}
