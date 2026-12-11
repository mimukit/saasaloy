// The minimum-build check. The api answers `GET /mobile/version` with `{ minBuild }`, and
// a native build below it shows the "update required" screen. A JS update never lifts a
// build past the gate, because the build number lives in the installed binary.
//
// The gate fails open: no answer from the api, or a build number that does not parse,
// lets the app run. An offline phone still opens, and a development client with no store
// build number still works.

/** The native build number as a non-negative integer, or `null` when it is not one. */
export function parseBuildNumber(raw?: string | null): number | null {
  if (raw === null || raw === undefined || !/^\d+$/u.test(raw.trim())) {
    return null;
  }
  return Number(raw.trim());
}

/** True when `build` is at or above the api's minimum. */
export function isBuildSupported(build: number, minBuild: number): boolean {
  return build >= minBuild;
}

export type GateState = "supported" | "update-required";

/** What the app shows, from its build number and the api's minimum. */
export function gateState(
  build: number | null,
  minBuild: number | null
): GateState {
  if (build === null || minBuild === null) {
    return "supported";
  }
  return isBuildSupported(build, minBuild) ? "supported" : "update-required";
}

/**
 * Where the update button sends the user. Android opens the Play Store listing of this
 * application id. iOS needs the numeric App Store id, which the app does not hold yet, so
 * there is no button there.
 */
export function storeUrl(
  platform: string,
  applicationId: string | null
): string | null {
  if (platform !== "android" || !applicationId) {
    return null;
  }
  return `market://details?id=${applicationId}`;
}
