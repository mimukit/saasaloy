// The session's home on the device. The Expo auth client keeps two values under the
// app's scheme: the session cookie (`<prefix>_cookie`) and the last session it read
// (`<prefix>_session_data`). This file wraps `expo-secure-store`, so the values sit in
// the Android Keystore and the iOS Keychain, and adds the two reads the app needs on top.
//
// It imports nothing from Expo: `./auth.ts` hands it `expo-secure-store`, and a test
// hands it a map.

/** The part of `expo-secure-store` the session needs. */
export interface SecureBackend {
  getItem(key: string): string | null;
  getItemAsync(key: string): Promise<string | null>;
  setItem(key: string, value: string): void;
  setItemAsync(key: string, value: string): Promise<void>;
}

/** The storage keys the Expo auth client writes for `prefix`. */
export function sessionKeys(prefix: string): { cookie: string; cache: string } {
  return { cookie: `${prefix}_cookie`, cache: `${prefix}_session_data` };
}

/** The auth client marks a value it split across several keys with this prefix. */
const CHUNKED = "ba-chunks:";

/**
 * Whether a stored cookie value holds at least one cookie. The client writes `{}` when it
 * signs out, and a value split across keys holds a cookie by definition.
 */
export function holdsCookie(stored: string | null): boolean {
  if (stored === null || stored === "") {
    return false;
  }
  if (stored.startsWith(CHUNKED)) {
    return true;
  }
  try {
    const parsed: unknown = JSON.parse(stored);
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      Object.keys(parsed).length > 0
    );
  } catch {
    return false;
  }
}

export interface SessionStore extends SecureBackend {
  /** True when a session cookie is on the device, before any network call. */
  hasSession(): Promise<boolean>;
  /** Forget the cookie and the cached session, as a sign-out does. */
  clear(): Promise<void>;
}

/** The storage the Expo auth client takes, with the session reads on top. */
export function createSessionStore(
  backend: SecureBackend,
  prefix: string
): SessionStore {
  const keys = sessionKeys(prefix);
  return {
    getItem: (key) => backend.getItem(key),
    getItemAsync: (key) => backend.getItemAsync(key),
    setItem: (key, value) => backend.setItem(key, value),
    setItemAsync: (key, value) => backend.setItemAsync(key, value),
    hasSession: async () =>
      holdsCookie(await backend.getItemAsync(keys.cookie)),
    clear: async () => {
      // `{}` is what the client itself writes on sign-out, so its own reads stay valid.
      await backend.setItemAsync(keys.cookie, "{}");
      await backend.setItemAsync(keys.cache, "{}");
    },
  };
}
