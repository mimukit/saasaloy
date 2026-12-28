// Guards three packages that `modules/mobile/files/package.json` lists and no source file
// imports. Expo's native code and NativeWind take them as peers with an open range, so
// without a pin pnpm installs the newest release, and the Android build stops when that is
// newer than the Expo SDK supports. No other check sees it: CI bundles the JavaScript and
// never runs Gradle. `pnpm deps:check` holds the versions to the SDK's own list.
//
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { isExactVersion } from "./verify-pins.ts";

const { dependencies } = JSON.parse(
  readFileSync(
    new URL("../modules/mobile/files/package.json", import.meta.url),
    "utf-8"
  )
) as { dependencies: Record<string, string> };

for (const name of [
  "react-native-gesture-handler",
  "react-native-reanimated",
  "react-native-worklets",
]) {
  it(`mobile pins ${name}, a native peer of Expo`, () => {
    assert.ok(
      isExactVersion(dependencies[name] ?? ""),
      `${name} has no exact version in modules/mobile/files/package.json. Take it from bundledNativeModules.json of the pinned expo version.`
    );
  });
}
