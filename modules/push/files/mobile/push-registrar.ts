// This phone's registration with the api: register it for whoever signs in, and forget it at
// sign-out. It imports nothing from Expo or the api client; `./push.ts` passes those in, and
// a test passes fakes.
//
// The hard case is a sign-out with no network. The api then still holds the row, and there
// is no session left to delete it with. So the row's id goes on a `pending` list on the
// phone before the first try, and leaves the list only when the api has answered. The next
// launch, and each return to the app, tries again.

export interface PushRegistration {
  /** The row the phone holds now, or `null`. */
  id: string | null;
  /** Rows to delete on the api. */
  pending: string[];
}

export interface PushRegistrarDeps {
  /** The device token, or `null` when the person refused or the phone has none. */
  getToken: () => Promise<string | null>;
  /** `POST /push/devices`. Answers with the row's id, and throws when it fails. */
  create: (token: string) => Promise<string>;
  /** `DELETE /push/devices/:id`. Throws when the api did not answer. */
  remove: (id: string) => Promise<void>;
  load: () => Promise<PushRegistration>;
  save: (state: PushRegistration) => Promise<void>;
  /** The longest a sign-out waits for the api. */
  releaseTimeoutMs?: number;
}

export interface PushRegistrar {
  /** Register the phone for the signed-in user. Never throws. */
  register: () => Promise<void>;
  /** Forget the phone, at sign-out. Never throws, and answers within the timeout. */
  release: () => Promise<void>;
  /** Try the pending deletes again. Never throws. */
  flush: () => Promise<void>;
}

const DEFAULT_RELEASE_TIMEOUT_MS = 4000;

export function createPushRegistrar(deps: PushRegistrarDeps): PushRegistrar {
  let state: PushRegistration | undefined;
  /** Counts sign-outs, so a registration that ends after one knows it is stale. */
  let signOuts = 0;
  /** Registrations run one after another: the last user's must land before the next one's. */
  let queue: Promise<void> = Promise.resolve();

  async function current(): Promise<PushRegistration> {
    const loaded = state ?? (await deps.load());
    // Another call may have loaded it while this one waited; the first one wins.
    state ??= loaded;
    return state;
  }

  async function update(
    change: (from: PushRegistration) => PushRegistration
  ): Promise<void> {
    const next = change(await current());
    state = next;
    await deps.save(next);
  }

  async function flush(): Promise<void> {
    try {
      const { pending } = await current();
      for (const id of pending) {
        try {
          await deps.remove(id);
        } catch {
          // Still pending; the next flush tries again.
          continue;
        }
        await update((from) => ({
          ...from,
          pending: from.pending.filter((other) => other !== id),
        }));
      }
    } catch {
      // The phone's storage failed. Nothing is lost: `pending` is as it was.
    }
  }

  async function registerNow(startedAt: number): Promise<void> {
    await flush();
    const token = await deps.getToken();
    if (token === null || startedAt !== signOuts) {
      return;
    }
    const id = await deps.create(token);
    if (startedAt !== signOuts) {
      // The person signed out while the request was on its way.
      await update((from) => ({ ...from, pending: [...from.pending, id] }));
      await flush();
      return;
    }
    await update((from) => ({
      id,
      // A new token made a second row, and the first one is dead. `id` itself is live, so it
      // never stays on the list.
      pending: [...from.pending, ...(from.id === null ? [] : [from.id])].filter(
        (other) => other !== id
      ),
    }));
  }

  return {
    flush,

    register() {
      const startedAt = signOuts;
      queue = queue.then(async () => {
        if (startedAt !== signOuts) {
          return;
        }
        try {
          await registerNow(startedAt);
        } catch {
          // No network, or the api refused. The next launch registers again.
        }
      });
      return queue;
    },

    async release() {
      signOuts += 1;
      try {
        await update((from) => ({
          id: null,
          pending: from.id === null ? from.pending : [...from.pending, from.id],
        }));
      } catch {
        // `state` in memory already holds the change, so the flush below still runs.
      }
      await settled(
        flush(),
        deps.releaseTimeoutMs ?? DEFAULT_RELEASE_TIMEOUT_MS
      );
    },
  };
}

/** Wait for `work`, but no longer than `timeoutMs`. */
async function settled(work: Promise<void>, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    work,
    // oxlint-disable-next-line promise/avoid-new -- setTimeout has no promise form in React Native
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    }),
  ]);
  clearTimeout(timer);
}
