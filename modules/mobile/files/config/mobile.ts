import { defineSection } from "@repo/config/define";

// The mobile app's identity. Every value here is the same in every deployment of this
// project, because two deployments of one project ship one app to the stores.
// `apps/mobile/app.config.ts` reads it and adds `.dev` or `.preview` per build variant.
//
// The store ids are permanent: Google Play and the App Store never let an app change its
// package or bundle identifier after the first upload. Set yours in `../project.ts`
// before the first build, and replace `com.example`, which both stores refuse.

// `my-app` becomes `myapp`, and `1app` becomes `app1app`: an Android package segment takes
// letters, digits and underscores, and starts with a letter. Not exported, because every
// function a section file exports is read as a section factory.
function idSegment(projectName: string): string {
  const segment = projectName.toLowerCase().replaceAll(/[^a-z0-9]/gu, "");
  return /^[a-z]/u.test(segment) ? segment : `app${segment}`;
}

const PROJECT = idSegment("{{PROJECT_NAME}}");

/** The `mobile` section. Override any leaf of it in `../project.ts`. */
export function mobileConfig() {
  return defineSection("mobile", {
    /** The name under the launcher icon. */
    name: "{{PROJECT_NAME}}",
    /** The Expo project slug, which EAS uses to name the project. */
    slug: "{{PROJECT_NAME}}",
    /**
     * The URL scheme the app opens on, such as `myapp://`. The api trusts `<scheme>://`
     * as an origin, so a sign-in from the app passes Better Auth's origin check.
     */
    scheme: PROJECT,
    /** The Google Play application id. */
    androidPackage: `com.example.${PROJECT}`,
    /** The App Store bundle identifier. */
    iosBundleIdentifier: `com.example.${PROJECT}`,
  });
}
