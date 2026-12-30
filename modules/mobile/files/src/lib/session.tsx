import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { ReactNode } from "react";
import { loadSession, signOut as signOutOnApi } from "@mobile/lib/auth";
import type { MobileSession } from "@mobile/lib/auth";

// The session every screen reads. The root layout guards routes with `status`: the tabs
// while signed in, sign-in and sign-up while anonymous. A screen calls `refresh()` after
// a sign-in or a sign-up and `signOut()` to leave.

export type SessionStatus = "loading" | "signed-in" | "anonymous";

interface SessionValue {
  status: SessionStatus;
  session: MobileSession | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({
  children,
  beforeSignOut,
}: {
  children: ReactNode;
  /** Awaited before each sign-out, while the session still exists. */
  beforeSignOut?: () => Promise<void>;
}) {
  const [session, setSession] = useState<MobileSession | null>(null);
  const [status, setStatus] = useState<SessionStatus>("loading");

  const refresh = useCallback(async () => {
    const next = await loadSession();
    setSession(next);
    setStatus(next ? "signed-in" : "anonymous");
  }, []);

  const signOut = useCallback(async () => {
    await beforeSignOut?.();
    await signOutOnApi();
    setSession(null);
    setStatus("anonymous");
  }, [beforeSignOut]);

  useEffect(() => {
    let active = true;
    void loadSession().then((loaded) => {
      if (active) {
        setSession(loaded);
        setStatus(loaded ? "signed-in" : "anonymous");
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const value = useMemo(
    () => ({ status, session, refresh, signOut }),
    [status, session, refresh, signOut]
  );
  return <SessionContext value={value}>{children}</SessionContext>;
}

/** The session, from any screen under `SessionProvider`. */
export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) {
    throw new Error("useSession needs a SessionProvider above it.");
  }
  return value;
}
