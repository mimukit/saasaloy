import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import type { ReactNode } from "react";

import type { ShellExtension } from "@repo/ui/lib/shell/extensions";
import { LINK_EVENT } from "@repo/validators/mobile-webview-push";

import { API_CREDENTIALS, api } from "@app/lib/api";
import { apiBaseUrl } from "@app/lib/auth";
import { nativeApp } from "@app/lib/native-app";
import { openPushLink, registerPhone } from "@app/lib/webview-push";

// Push inside the mobile app, while the page holds the session. The shell mounts only for a
// signed-in person, so each sign-in and each page load registers the phone again. In a
// browser it does nothing.

async function markRead(id: string): Promise<void> {
  // Plain `fetch`: the route belongs to `notification`, which this module does not need.
  await fetch(`${apiBaseUrl}/notifications/${encodeURIComponent(id)}/read`, {
    credentials: API_CREDENTIALS,
    method: "POST",
  });
}

function WebviewPushProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  useEffect(() => {
    void registerPhone(nativeApp, (device) =>
      api.push.devices.$post({ json: device })
    );
  }, []);

  useEffect(() => {
    const open = () => {
      void openPushLink(nativeApp, {
        markRead: (id) => {
          // A mark that fails leaves the notification unread, which the list shows.
          void markRead(id)
            .catch(() => null)
            .then(() =>
              Promise.all([
                queryClient.invalidateQueries({ queryKey: ["nav-count"] }),
                queryClient.invalidateQueries({ queryKey: ["notifications"] }),
              ])
            );
        },
        open: (path) => {
          void navigate({ href: path });
        },
      });
    };
    // A tap that started the app came before this page.
    open();
    return nativeApp.on(LINK_EVENT, open);
  }, [navigate, queryClient]);

  return children;
}

/** The push part of the shell, an `app.shellExtensions` row. Only with `push`. */
export function webviewPushExtension(): ShellExtension {
  return { Provider: WebviewPushProvider, id: "mobile-webview-push" };
}
