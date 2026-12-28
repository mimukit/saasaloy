// One `get-session` call for each page load, and who hears about its answer. `./auth.ts` holds
// the instance. It imports nothing, so a test loads it as it is.

/** What the auth client answers. `error` is set when the api gave no answer to rely on. */
export interface SessionAnswer<Session> {
  data: Session | null;
  error?: unknown;
}

export interface SessionCache<Session> {
  load: () => Promise<Session | null>;
  /** Drop the answer, so the next `load` asks again. */
  forget: () => void;
  /** Drop the answer after a sign-out that the api confirmed, and report it at once. */
  end: () => void;
}

export function createSessionCache<Session>(
  read: () => Promise<SessionAnswer<Session>>,
  /** Hears each answer, never a failure: a request that failed says nothing about the session. */
  onAnswer: (session: Session | null) => void
): SessionCache<Session> {
  let cached: Promise<Session | null> | null = null;

  function ask(): Promise<Session | null> {
    const request: Promise<Session | null> = read()
      .catch((error: unknown) => ({ data: null, error }))
      .then(({ data, error }) => {
        // After a `forget`, this answer is about a session that may be gone.
        const current = cached === request;
        if (error) {
          if (current) {
            cached = null;
          }
          return null;
        }
        if (current) {
          onAnswer(data);
        }
        return data;
      });
    return request;
  }

  return {
    end: () => {
      cached = null;
      onAnswer(null);
    },
    forget: () => {
      cached = null;
    },
    load: () => {
      cached ??= ask();
      return cached;
    },
  };
}
