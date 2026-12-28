import { appSessionObservers } from "./session-observers.generated";

// What an installed module does each time this app learns who is signed in: on the first
// load, after a sign-in and after a sign-out, on the auth screens too. A module adds one with
// an `app.sessionObservers` row, and the CLI writes the rows into
// `./session-observers.generated.ts`. One of your own goes after the spread.

/** Gets the user's id, or `null` when the api answered that nobody is signed in. */
export type SessionObserver = (userId: string | null) => void | Promise<void>;

const OBSERVERS: readonly SessionObserver[] = [...appSessionObservers];

/** Tell every observer. One that fails never reaches the page. */
export async function observeSession(
  userId: string | null,
  observers: readonly SessionObserver[] = OBSERVERS
): Promise<void> {
  await Promise.allSettled(observers.map(async (observer) => observer(userId)));
}
