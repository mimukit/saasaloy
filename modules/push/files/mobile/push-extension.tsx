import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { AppState } from "react-native";
import { pushRegistrar, setPushUser } from "@mobile/lib/push";
import { isForUser, linkFor, screenOf } from "@mobile/lib/push-target";
import { useSession } from "@mobile/lib/session";
import type { SessionExtension } from "@mobile/lib/session-extensions";
import { SESSION_OWNER } from "@mobile/lib/session-owner";

/** Registers the phone for whoever is signed in, and opens the screen a tapped push names. */
function PushSession() {
  const { status, userId } = useSession();
  const router = useRouter();
  // `undefined` until it is known, and `null` when no push was tapped. It also holds the tap
  // that started the app.
  const tapped = Notifications.useLastNotificationResponse();

  useEffect(() => {
    setPushUser(userId);
    // `register` tries the pending deletes first. This app cannot register the phone while
    // another module holds the session: that module takes the id and the token with `claim`.
    void (userId === null || SESSION_OWNER
      ? pushRegistrar.flush()
      : pushRegistrar.register());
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
    if (SESSION_OWNER) {
      const link = linkFor(data, userId);
      if (link) {
        SESSION_OWNER.openLink(link);
      }
      return;
    }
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
