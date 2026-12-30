import { toInternalPath } from "@repo/ui/lib/shell/destination";
import { readPushDevice, takeLink } from "@repo/validators/mobile-webview-push";
import type { PushDeviceInput } from "@repo/validators/push";
import type { NativeApp } from "@app/lib/native-app";

// The page's half of push inside the mobile app. `webview-push-extension.tsx` runs both while
// a person is signed in. It imports no client, so a test loads it as it is.

/**
 * Register this phone with the page's own session. A phone with no token registers nothing.
 * A failure is left for the next page load, which tries again.
 */
export async function registerPhone(
  app: NativeApp,
  register: (device: PushDeviceInput) => Promise<unknown>
): Promise<void> {
  try {
    if (await app.has(readPushDevice)) {
      const { device } = await app.call(readPushDevice, {});
      if (device) {
        await register(device);
      }
    }
  } catch {
    // No push for now. The page itself works without it.
  }
}

export interface LinkActions {
  open: (path: string) => void;
  markRead: (notificationId: string) => void;
}

/** Open what a tapped push names. A path that could leave this app opens nothing. */
export async function openPushLink(
  app: NativeApp,
  { markRead, open }: LinkActions
): Promise<void> {
  try {
    if (!(await app.has(takeLink))) {
      return;
    }
    const { link } = await app.call(takeLink, {});
    // `notify` takes a space in an `href`, and a path here cannot hold one.
    const path = toInternalPath(link?.path.replaceAll(" ", "%20"));
    if (!link || path === undefined) {
      return;
    }
    if (link.notificationId !== null) {
      markRead(link.notificationId);
    }
    open(path);
  } catch {
    // The tap is lost, and the notification stays unread in the list.
  }
}
