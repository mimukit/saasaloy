import { createClient } from "@repo/auth/client";

import { appEnv } from "@app/env";
import { createSessionCache } from "@app/lib/session-cache";
import { observeSession } from "@app/lib/session-observers";

// The customer app's auth client and session cache. It signs in on the client instance at
// `/auth`, the one every account signs up on, and holds the `client.session_token` cookie.
// The admin app signs in on `/admin/auth` with its own cookie, so a person can hold both
// sessions in one browser and neither replaces the other (ADR 0050).
//
// The guard here is the session alone: any signed-in account may open this app. A screen
// that needs a role checks it itself, and the api checks it again on every call.

/**
 * Origin the SPA calls for both api and auth requests. `apps/api` runs on 4000 in dev.
 * `src/env.ts` validates `PUBLIC_API_URL`, which Vite inlines at build time. There is no
 * fallback. With the key unset, `src/main.tsx` stops the app at start and names the key.
 * This file only defers that error to the first use, because a unit test that reaches the
 * api client imports it, and CI has no `.env`.
 */
export const apiBaseUrl = readApiBaseUrl();

// Better Auth checks the origin when it builds the client, so an unset key gets no client.
export const auth =
  typeof apiBaseUrl === "string"
    ? createClient(apiBaseUrl)
    : (apiBaseUrl as ReturnType<typeof createClient>);

/**
 * Stands in for a value the environment could not give: reading it throws `error`, and so
 * does putting it in a template string or a `new URL`.
 */
function throwsOnUse(error: unknown) {
  return new Proxy(
    {},
    {
      get() {
        throw error;
      },
    }
  );
}

function readApiBaseUrl(): string {
  try {
    return appEnv().PUBLIC_API_URL;
  } catch (error) {
    return throwsOnUse(error) as string;
  }
}

/** The signed-in session. */
export type AppSession = typeof auth.$Infer.Session;

const sessions = createSessionCache<AppSession>(
  () => auth.getSession(),
  (session) => {
    void observeSession(session?.user.id ?? null);
  }
);

/**
 * Read the current session, once per page load. Returns `null` when anonymous.
 *
 * The root guard runs on every navigation, so the promise is cached: one `get-session`
 * call per load rather than one per click. A failed call clears the cache and reads as
 * anonymous, which sends the visitor to sign in rather than to an error screen.
 */
export function loadSession(): Promise<AppSession | null> {
  return sessions.load();
}

/** Drop the cached session. Call after any sign-in, before `router.invalidate()`. */
export function forgetSession(): void {
  sessions.forget();
}

/**
 * Drop the cached session after a sign-out the api confirmed, before `router.invalidate()`.
 * It tells the session observers at once, because the next `get-session` may fail.
 */
export function endSession(): void {
  sessions.end();
}
