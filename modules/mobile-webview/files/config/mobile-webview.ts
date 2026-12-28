import { defineSection } from "@repo/config/define";

// `mobile-webview`'s config section. Read it as `config["mobile-webview"]`: the key is the
// module name, and a hyphen in a key needs the bracket form.

/** The `mobile-webview` section. Override it in `../project.ts`. */
export function mobileWebviewConfig() {
  return defineSection("mobile-webview", {
    /**
     * Origins besides `apps/app` that may load inside the WebView, such as
     * `https://pay.example`. Use it for a hosted page that sends the person back to
     * `apps/app`. They get no bridge. Every other origin opens in the phone's browser.
     */
    navigationOrigins: [] as readonly string[],
  });
}
