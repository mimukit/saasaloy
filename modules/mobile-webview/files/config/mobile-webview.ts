import { defineSection } from "@repo/config/define";

// `mobile-webview`'s config section. Read it as `config["mobile-webview"]`: the key is the
// module name, and a hyphen in a key needs the bracket form.

interface MobileWebviewValues {
  /**
   * Who signs a person in. `web`: the page does, the app opens on it, and the native tabs,
   * sign-in and sign-up screens are closed. `native`: the native screens stay, and the page
   * has a sign-in of its own.
   */
  session: "native" | "web";
  /**
   * Origins besides `apps/app` that may load inside the WebView, such as
   * `https://pay.example`. Use it for a hosted page that sends the person back to
   * `apps/app`. They get no bridge. Every other origin opens in the phone's browser.
   */
  navigationOrigins: readonly string[];
}

/** The `mobile-webview` section. Override it in `../project.ts`. */
export function mobileWebviewConfig() {
  const values: MobileWebviewValues = {
    navigationOrigins: [],
    session: "web",
  };
  return defineSection("mobile-webview", values);
}
