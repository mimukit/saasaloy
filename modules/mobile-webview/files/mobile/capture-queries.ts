import type { AndroidConfig } from "expo/config-plugins";

// Which camera apps the Android manifest asks about. It imports only types, so a test loads it
// as it is. `./webview-config.ts` puts it into the Expo config.

type AndroidManifest = AndroidConfig.Manifest.AndroidManifest;

/** What `<input type="file" capture>` opens. */
export const CAPTURE_ACTIONS = [
  "android.media.action.IMAGE_CAPTURE",
  "android.media.action.VIDEO_CAPTURE",
];

/**
 * Let the app see the camera apps. Android 11 and later hide every app that the manifest does
 * not ask about. react-native-webview then finds no camera and never answers the page, so
 * `<input capture>` does nothing, and each later file input of that page is dead too.
 */
export function withCaptureQueries(manifest: AndroidManifest): AndroidManifest {
  const queries = manifest.manifest.queries ?? [];
  const known = new Set(
    queries.flatMap(({ intent = [] }) =>
      intent.flatMap(({ action = [] }) =>
        action.map(({ $ }) => $["android:name"])
      )
    )
  );
  const missing = CAPTURE_ACTIONS.filter((name) => !known.has(name));
  return {
    ...manifest,
    manifest: {
      ...manifest.manifest,
      queries: [
        ...queries,
        ...missing.map((name) => ({
          intent: [{ action: [{ $: { "android:name": name } }] }],
        })),
      ],
    },
  };
}
