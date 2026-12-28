import { config } from "@repo/config";
import { PageSessionProvider } from "@mobile/components/page-session-provider";
import type { SessionOwner } from "@mobile/lib/session-owner";

/** The `mobile.sessionOwners` row: the web page, unless the config keeps the native sign-in. */
export function webSessionOwner(): SessionOwner | null {
  return config["mobile-webview"].session === "web"
    ? { Provider: PageSessionProvider, id: "mobile-webview", screen: "web" }
    : null;
}
