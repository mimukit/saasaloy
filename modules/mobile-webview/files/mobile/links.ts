import type { OwnerLink } from "@mobile/lib/session-owner";

// The link of a tapped push, held until the page takes it. The page may still be loading when
// the push is tapped, or load again, so the app keeps the link and only says that it waits.
//
// It imports only a type, so a test loads it as it is.

export interface LinkStore {
  /** Keep a link, in place of the one before it, and tell the page. */
  put: (link: OwnerLink) => void;
  /** Whether a link waits. */
  waits: () => boolean;
  /** The link, once. `null` when none waits, or it is for somebody else. */
  take: (userId: string | null | undefined) => OwnerLink | null;
  /** Hear that a link waits. Returns the way to stop. */
  subscribe: (listener: () => void) => () => void;
}

export function createLinkStore(): LinkStore {
  let waiting: OwnerLink | null = null;
  const listeners = new Set<() => void>();
  return {
    put: (link) => {
      waiting = link;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    take: (userId) => {
      const link = waiting;
      waiting = null;
      return link !== null && link.userId === userId ? link : null;
    },
    waits: () => waiting !== null,
  };
}

export const links = createLinkStore();
