import type { ComponentType, ReactNode } from "react";

// Who signs a person in. By default the app does, on its own sign-in screens. An installed
// module can take that over with a `mobile.sessionOwners` row, as `mobile-webview` does when
// the web page holds the session. The root layout then mounts the owner's provider in place
// of `SessionProvider`, and closes the tabs and the sign-in screens.
//
// It imports only types, so a test loads it as it is. The owner itself is in
// `./session-owner.ts`.

/** What a tapped push opens in the app the owner shows. */
export interface OwnerLink {
  /** A path of that app, such as `/orders/42`. */
  path: string;
  /** The notification to mark read, when the push came from one. */
  notificationId: string | null;
  /** The user the push was sent to. Nobody else may open it. */
  userId: string;
}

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
  /** Shows the owner's screen and opens the link there. */
  openLink: (link: OwnerLink) => void;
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
