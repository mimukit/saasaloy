import { describe, expect, it } from "vitest";
import { CAPTURE_ACTIONS, withCaptureQueries } from "./capture-queries";

const VIEW = {
  intent: [
    { action: [{ $: { "android:name": "android.intent.action.VIEW" } }] },
  ],
};

function manifest(queries: (typeof VIEW)[]) {
  return {
    manifest: {
      $: { "xmlns:android": "http://schemas.android.com/apk/res/android" },
      queries,
    },
  };
}

function actions(result: ReturnType<typeof withCaptureQueries>) {
  return result.manifest.queries.map(
    ({ intent }) => intent?.[0]?.action?.[0]?.$["android:name"]
  );
}

describe(withCaptureQueries, () => {
  it("asks for the camera apps and keeps the other queries", () => {
    expect(actions(withCaptureQueries(manifest([VIEW])))).toStrictEqual([
      "android.intent.action.VIEW",
      ...CAPTURE_ACTIONS,
    ]);
  });

  it("adds nothing the second time", () => {
    const once = withCaptureQueries(manifest([]));

    expect(withCaptureQueries(once)).toStrictEqual(once);
  });
});
