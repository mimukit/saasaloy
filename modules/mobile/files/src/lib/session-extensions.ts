import type { ComponentType } from "react";
import { mobileSessionExtensions } from "./session-extensions.generated";

// What an installed module adds to the signed-in app without editing it: a component the
// root layout keeps mounted, and work to do before a sign-out. A module adds one with a
// `mobile.sessionExtensions` row, and the CLI writes the rows into
// `./session-extensions.generated.ts`. One of your own goes after the spread.

export interface SessionExtension {
  /** The module's name. */
  id: string;
  /** Mounted in every session state, inside `SessionProvider` and beside the routes. */
  Component?: ComponentType;
  /**
   * Runs while the session still exists. The sign-out waits for it, so it must answer
   * within a few seconds even with no network. A failure never stops the sign-out.
   */
  beforeSignOut?: () => Promise<void>;
}

export const SESSION_EXTENSIONS: readonly SessionExtension[] = [
  ...mobileSessionExtensions,
];

/** Run every extension's sign-out work, and swallow what fails. */
export async function beforeSignOut(): Promise<void> {
  await Promise.allSettled(
    SESSION_EXTENSIONS.map((extension) => extension.beforeSignOut?.())
  );
}
