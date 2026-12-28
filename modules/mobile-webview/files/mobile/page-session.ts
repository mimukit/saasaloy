// Who is signed in on the web page, as the page last reported it. The bridge writes it, and
// `page-session-provider.tsx` gives it to the screens when the page owns the session.
//
// It imports nothing, so a test loads it as it is.

/** The user's id, `null` when nobody is signed in, `undefined` until the page reports. */
export type PageUser = string | null | undefined;

export interface PageSession {
  get: () => PageUser;
  subscribe: (listener: () => void) => () => void;
  /** Take a report. It answers when the work of a sign-out is done. */
  report: (userId: string | null) => Promise<void>;
  /** What to run once a person has left. Returns the way to take it back. */
  onLeave: (work: () => Promise<void>) => () => void;
}

export function createPageSession(): PageSession {
  let user: PageUser;
  let leave: (() => Promise<void>) | undefined;
  const listeners = new Set<() => void>();

  return {
    get: () => user,
    onLeave: (work) => {
      leave = work;
      return () => {
        if (leave === work) {
          leave = undefined;
        }
      };
    },
    report: async (userId) => {
      if (userId === user) {
        return;
      }
      // Also for a first report of nobody: the app may have closed right after a sign-out,
      // before the page could report it.
      const left = user !== null && (user !== undefined || userId === null);
      user = userId;
      for (const listener of listeners) {
        listener();
      }
      if (left) {
        await leave?.();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const pageSession = createPageSession();
