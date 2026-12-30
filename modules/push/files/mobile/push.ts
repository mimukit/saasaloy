import { config } from "@repo/config";
import { randomUUID } from "expo-crypto";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { api } from "@mobile/lib/api";
import { createPushRegistrar } from "@mobile/lib/push-registrar";
import type { PushRegistration } from "@mobile/lib/push-registrar";
import { isForUser } from "@mobile/lib/push-target";

// The push half that touches the phone and the api. The rules are in `./push-registrar.ts`
// and `./push-target.ts`, which a test can load.

const STORAGE_KEY = `${config.mobile.scheme}_push_device`;

/** Expo shows a push that names no channel on this one. */
const ANDROID_CHANNEL = "default";

let signedInUser: string | null = null;

/** Tell the foreground handler who is signed in. */
export function setPushUser(userId: string | null): void {
  signedInUser = userId;
}

// Decides what a push does while the app is open. Without a handler it shows nothing.
Notifications.setNotificationHandler({
  handleNotification: (notification) => {
    const mine = isForUser(notification.request.content.data, signedInUser);
    return Promise.resolve({
      shouldPlaySound: mine,
      shouldSetBadge: false,
      shouldShowBanner: mine,
      shouldShowList: mine,
    });
  },
});

/**
 * Ask for permission once, and answer with the Expo push token. `null`
 * when the person said no. Throws with no network, or in a build with no EAS project id or
 * no Firebase file.
 */
async function getToken(): Promise<string | null> {
  if (Platform.OS === "android") {
    // Android 13 shows the permission question only once a channel exists.
    await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL, {
      importance: Notifications.AndroidImportance.HIGH,
      name: "Notifications",
    });
  }
  let permission = await Notifications.getPermissionsAsync();
  if (permission.status === Notifications.PermissionStatus.UNDETERMINED) {
    permission = await Notifications.requestPermissionsAsync();
  }
  if (!permission.granted) {
    return null;
  }
  const token = await Notifications.getExpoPushTokenAsync();
  return token.data;
}

async function load(): Promise<PushRegistration> {
  const empty: PushRegistration = { id: null, pending: [] };
  const stored = await SecureStore.getItemAsync(STORAGE_KEY);
  if (stored === null) {
    return empty;
  }
  try {
    const value = JSON.parse(stored) as Partial<PushRegistration> | null;
    return {
      id: typeof value?.id === "string" ? value.id : null,
      pending: Array.isArray(value?.pending) ? value.pending : [],
    };
  } catch {
    return empty;
  }
}

/** This phone's registration. The `push` session extension drives it. */
export const pushRegistrar = createPushRegistrar({
  create: async (id, token, signal) => {
    const platform = Platform.OS === "ios" ? "ios" : "android";
    const response = await api.push.devices.$post(
      { json: { id, platform, token } },
      { init: { signal } }
    );
    if (!response.ok) {
      throw new Error(`The api answered ${response.status}.`);
    }
  },
  getToken: async () => {
    try {
      return await getToken();
    } catch (error) {
      // A build with no EAS project id or no Firebase file ends here. Say so in the Metro
      // log, because the app itself shows nothing.
      // oxlint-disable-next-line no-console -- the Metro log is the only place a developer looks
      console.warn("push: this phone has no push token.", error);
      return null;
    }
  },
  load,
  newId: randomUUID,
  remove: async (id, signal) => {
    const response = await api.push.devices[":id"].$delete(
      { param: { id } },
      { init: { signal } }
    );
    if (!response.ok) {
      throw new Error(`The api answered ${response.status}.`);
    }
  },
  save: (state) => SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(state)),
});
