import { defineSection } from "@repo/config/define";

// `mobile-eas`'s config section. Read it as `config["mobile-eas"]`: the key is the module
// name, and a hyphen in a key needs the bracket form.

/** The `mobile-eas` section. Override it in `../project.ts`. */
export function mobileEasConfig() {
  return defineSection("mobile-eas", {
    /**
     * The SHA-256 fingerprints of the keys that sign the Android app, such as
     * `14:6D:E9:…:5C` (32 bytes). `/.well-known/assetlinks.json` on the web app lists
     * them, so Android opens the site's links in the app. List the Play app signing key
     * (Play Console, Test and release, App integrity) and the EAS upload key
     * (`eas credentials --platform android`). Empty serves an empty list, which links
     * nothing.
     */
    androidCertFingerprints: [] as readonly string[],
  });
}
