import type { AppType } from "@repo/api/client";
import { mobileVersion } from "@repo/validators/mobile";
import { hc } from "hono/client";
import { apiBaseUrl, auth } from "@mobile/lib/auth";

// The typed api client. A screen calls `api.<route>.$get()` and gets the route's own
// response type back, with no hand-written fetch.
//
// No `credentials: "include"`: a native fetch has no cookie jar to include. The session
// cookie comes from secure storage on each call instead. No `x-auth-audience` header
// either: the api reads the client session by default, which is the one this app holds.
export const api = hc<AppType>(apiBaseUrl, {
  headers: async (): Promise<Record<string, string>> => {
    const cookie = await auth.getCookie();
    return cookie ? { cookie } : {};
  },
});

/** The api's minimum native build, or `null` when the api cannot be reached. */
export async function fetchMinBuild(): Promise<number | null> {
  try {
    const response = await api.mobile.version.$get();
    if (!response.ok) {
      return null;
    }
    const parsed = mobileVersion.safeParse(await response.json());
    return parsed.success ? parsed.data.minBuild : null;
  } catch {
    return null;
  }
}
