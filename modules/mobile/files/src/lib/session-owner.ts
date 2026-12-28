import type { ComponentType, ReactNode } from "react";
import { mobileSessionOwners } from "./session-owners.generated";

// Who signs a person in. By default the app does, on its own sign-in screens. An installed
// module can take that over with a `mobile.sessionOwners` row, as `mobile-webview` does when
// the web page holds the session. The root layout then mounts the owner's provider in place
// of `SessionProvider`, and closes the tabs and the sign-in screens.

export interface SessionOwner {
  /** The module's name. */
  id: string;
  /** Provides `SessionContext` from `./session.tsx`. */
  Provider: ComponentType<{
    children: ReactNode;
    /** Run it once for each person who signs out. It never rejects. */
    beforeSignOut: () => Promise<void>;
  }>;
  /** The screen file under `src/app/` the app opens on, such as `web`. */
  screen: string;
}

/** The one owner, or `null` when no row takes the session. Two owners throw at start. */
export function pickSessionOwner(
  rows: readonly (SessionOwner | null)[]
): SessionOwner | null {
  const owners = rows.filter((row) => row !== null);
  if (owners.length > 1) {
    throw new Error(
      `Only one module can own the session. These do: ${owners.map(({ id }) => id).join(", ")}.`
    );
  }
  return owners[0] ?? null;
}

/** `null` while the app signs people in itself. */
export const SESSION_OWNER = pickSessionOwner(mobileSessionOwners);
