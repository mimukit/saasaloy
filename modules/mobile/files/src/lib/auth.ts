import { createExpoClient } from "@repo/auth/expo";
import { config } from "@repo/config";
import * as SecureStore from "expo-secure-store";
import { mobileEnv } from "@mobile/env";
import { createSessionStore } from "@mobile/lib/session-storage";

// The mobile app's auth client. It signs in on the client instance at `/auth`, the same
// accounts as `apps/app`, and keeps the session cookie in `expo-secure-store`. There is no
// browser cookie jar on a phone, so every auth and api call carries the cookie as a
// `Cookie` header.

/** Origin the app calls for both api and auth requests. `src/env.ts` validates it. */
export const apiBaseUrl = mobileEnv().EXPO_PUBLIC_API_URL;

/** The secure-store keys the session lives under. */
export const sessionStore = createSessionStore(
  SecureStore,
  config.mobile.scheme
);

export const auth = createExpoClient(apiBaseUrl, {
  scheme: config.mobile.scheme,
  storage: sessionStore,
});

/** The signed-in session. */
export type MobileSession = typeof auth.$Infer.Session;

/**
 * Read the current session, or `null` when anonymous. With no cookie on the device it
 * answers without a network call, so a signed-out phone opens on sign-in at once.
 */
export async function loadSession(): Promise<MobileSession | null> {
  if (!(await sessionStore.hasSession())) {
    return null;
  }
  try {
    const { data } = await auth.getSession();
    return data ?? null;
  } catch {
    return null;
  }
}

/**
 * Sign out on the api, and forget the session on the device even when the api cannot be
 * reached, so the phone never stays signed in after the person asked to leave.
 */
export async function signOut(): Promise<void> {
  await auth.signOut().catch(() => null);
  await sessionStore.clear();
}
