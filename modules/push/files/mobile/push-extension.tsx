import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { AppState } from "react-native";
import { pushRegistrar, setPushUser } from "@mobile/lib/push";
import { isForUser, screenOf } from "@mobile/lib/push-target";
import { useSession } from "@mobile/lib/session";
import type { SessionExtension } from "@mobile/lib/session-extensions";

/** Registers the phone for whoever is signed in, and opens the screen a tapped push names. */
function PushSession() {
  const { session, status } = useSession();
  const router = useRouter();
  const userId = session?.user.id ?? null;
  // `undefined` until it is known, and `null` when no push was tapped. It also holds the tap
  // that started the app.
  const tapped = Notifications.useLastNotificationResponse();

  useEffect(() => {
    setPushUser(userId);
    // `register` tries the pending deletes first.
    void (userId === null ? pushRegistrar.flush() : pushRegistrar.register());
  }, [userId]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        void pushRegistrar.flush();
      }
    });
    return () => {
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    // Signed out, the tap waits: the recipient may be about to sign in.
    if (!tapped || status !== "signed-in") {
      return;
    }
    Notifications.clearLastNotificationResponse();
    const { data } = tapped.notification.request.content;
    const screen = screenOf(data);
    if (screen !== null && isForUser(data, userId)) {
      router.navigate(screen);
    }
  }, [router, status, tapped, userId]);

  return null;
}

/** The `push` module's session extension, a `mobile.sessionExtensions` row. */
export function pushExtension(): SessionExtension {
  return {
    Component: PushSession,
    beforeSignOut: async () => {
      setPushUser(null);
      await Promise.all([
        pushRegistrar.release(),
        // What is in the tray belongs to the person who leaves.
        Notifications.dismissAllNotificationsAsync(),
      ]);
    },
    id: "push",
  };
}
