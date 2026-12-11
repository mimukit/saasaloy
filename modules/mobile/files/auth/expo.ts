import { expoClient } from "@better-auth/expo/client";
import type { ExpoClientStorage } from "@better-auth/expo/client";
import { createAuthClient } from "better-auth/client";
import { authClientPlugins } from "./client";

/** What a native app passes to `createExpoClient`. */
export interface ExpoClientOptions {
  /** The app's URL scheme, `config.mobile.scheme`. The server trusts `<scheme>://`. */
  scheme: string;
  /** `client`, or `<AUTH_COOKIE_PREFIX>-client` for a linked worktree's api. Other cookies are dropped. */
  cookiePrefix: string;
  /** Where the session cookie and the cached session live: `expo-secure-store` or a wrapper. */
  storage: ExpoClientStorage;
}

/**
 * The client-group client for a native app. It signs in on `/auth`, keeps the session
 * cookie in `storage`, and sends it as a `Cookie` header, because a native app has no
 * browser cookie jar. Read the header for your own api calls with `getCookie()`.
 */
export function createExpoClient(baseURL: string, options: ExpoClientOptions) {
  return createAuthClient({
    basePath: "/auth",
    baseURL,
    plugins: [
      ...authClientPlugins.plugins,
      expoClient({
        scheme: options.scheme,
        storagePrefix: options.scheme,
        cookiePrefix: options.cookiePrefix,
        storage: options.storage,
      }),
    ],
  });
}
