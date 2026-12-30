import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { SessionContext } from "@mobile/lib/session";
import type { SessionStatus, SessionValue } from "@mobile/lib/session";
import { pageSession } from "@mobile/lib/webview/page-session";
import type { PageUser } from "@mobile/lib/webview/page-session";

function statusOf(user: PageUser): SessionStatus {
  if (user === undefined) {
    return "loading";
  }
  return user === null ? "anonymous" : "signed-in";
}

/** The session every native screen reads while the web page is the one that signs people in. */
export function PageSessionProvider({
  beforeSignOut,
  children,
}: {
  beforeSignOut: () => Promise<void>;
  children: ReactNode;
}) {
  const user = useSyncExternalStore(pageSession.subscribe, pageSession.get);

  useEffect(() => pageSession.onLeave(beforeSignOut), [beforeSignOut]);

  const value = useMemo<SessionValue>(
    () => ({
      // The page reports each change by itself.
      refresh: () => Promise.resolve(),
      session: null,
      signOut: () =>
        Promise.reject(
          new Error("The web page holds the session. Sign out on the page.")
        ),
      status: statusOf(user),
      userId: user ?? null,
    }),
    [user]
  );
  return <SessionContext value={value}>{children}</SessionContext>;
}
