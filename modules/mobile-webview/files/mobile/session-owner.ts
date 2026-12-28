import { config } from "@repo/config";
import { router } from "expo-router";
import { PageSessionProvider } from "@mobile/components/page-session-provider";
import type { SessionOwner } from "@mobile/lib/session-owner";
import { links } from "./links";

/** The `mobile.sessionOwners` row: the web page, unless the config keeps the native sign-in. */
export function webSessionOwner(): SessionOwner | null {
  return config["mobile-webview"].session === "web"
    ? {
        Provider: PageSessionProvider,
        id: "mobile-webview",
        openLink: (link) => {
          router.navigate("/web");
          links.put(link);
        },
        screen: "web",
      }
    : null;
}
