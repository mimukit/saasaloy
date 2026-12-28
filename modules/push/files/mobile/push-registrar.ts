// This phone's registration with the api: register it for whoever signs in, and forget it at
// sign-out. It imports nothing from Expo or the api client; `./push.ts` passes those in, and
// a test passes fakes.
//
// The hard cases are a sign-out with no network and a request whose answer never comes. The
// api may then hold a row, and there is no session left to delete it with. So the phone makes
// the row's id itself, one for each sign-in, and saves it before it asks the api for
// anything. A sign-out moves the id to a `pending` list, and it leaves the list only when the
// api has answered the delete. The next launch, and each return to the app, tries again.

export interface PushRegistration {
  /** The row of the current sign-in, or `null` while nobody has one. */
  id: string | null;
  /** Rows to delete on the api. */
  pending: string[];
}

export interface PushRegistrarDeps {
  /** The device token, or `null` when the person refused or the phone has none. */
  getToken: () => Promise<string | null>;
  /** A random UUID. It is the only proof the delete asks for. */
  newId: () => string;
  /** `POST /push/devices`. Throws when it fails. */
  create: (id: string, token: string, signal: AbortSignal) => Promise<void>;
  /** `DELETE /push/devices/:id`. Throws when the api did not answer. */
  remove: (id: string, signal: AbortSignal) => Promise<void>;
  load: () => Promise<PushRegistration>;
  save: (state: PushRegistration) => Promise<void>;
  /** The longest one api call may take. React Native's own fetch has no limit. */
  requestTimeoutMs?: number;
  /** The longest a sign-out waits for the api. */
  releaseTimeoutMs?: number;
}

/** What the api needs to know this phone. */
export interface PushClaim {
  id: string;
  token: string;
}

export interface PushRegistrar {
  /**
   * The id and the token, for another holder of the session to register the phone with. The id
   * is saved first, so a sign-out can always delete the row. `null` when the phone has no
   * token, or the person signed out in the meantime. Never throws.
   */
  claim: () => Promise<PushClaim | null>;
  /** Register the phone for the signed-in user. Never throws. */
  register: () => Promise<void>;
  /** Forget the phone, at sign-out. Never throws, and answers within the timeout. */
  release: () => Promise<void>;
  /** Try the pending deletes again. Never throws. */
  flush: () => Promise<void>;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_RELEASE_TIMEOUT_MS = 4000;

export function createPushRegistrar(deps: PushRegistrarDeps): PushRegistrar {
  const requestTimeoutMs = deps.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  let state: PushRegistration | undefined;
  /** Counts sign-outs, so a registration that goes on after one knows it is stale. */
  let signOuts = 0;
  /** The last registration call. The next one waits for it, so the api sees them in order. */
  let creating: Promise<unknown> = Promise.resolve();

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

  async function removePending(id: string): Promise<void> {
    await inTime((signal) => deps.remove(id, signal), requestTimeoutMs);
    await update((from) => ({
      ...from,
      pending: from.pending.filter((other) => other !== id),
    }));
  }

  async function flush(): Promise<void> {
    try {
      const { pending } = await current();
      // A failed one stays on the list, and the next flush tries again.
      await Promise.allSettled(pending.map(removePending));
    } catch {
      // The phone's storage did not answer. The next flush reads it again.
    }
  }

  /** Name the row and save its id. `null` for a phone with no token, or a stale call. */
  async function nameRow(isStale: () => boolean): Promise<PushClaim | null> {
    // Outside every time limit: it can wait for the person to answer the permission question.
    const token = await deps.getToken();
    await creating;
    if (token === null || isStale()) {
      return null;
    }
    await update((from) => (from.id ? from : { ...from, id: deps.newId() }));
    const { id } = await current();
    return id === null || isStale() ? null : { id, token };
  }

  async function registerNow(): Promise<void> {
    const startedAt = signOuts;
    const isStale = (): boolean => startedAt !== signOuts;
    const row = await nameRow(isStale);
    if (row === null) {
      return;
    }
    const { id, token } = row;
    creating = inTime(
      (signal) => deps.create(id, token, signal),
      requestTimeoutMs
    ).catch(() => null);
    await creating;
    if (isStale()) {
      // The person signed out while the request was on its way, so the delete may have
      // reached the api first. Delete once more.
      await update((from) => ({
        ...from,
        pending: [...new Set([...from.pending, id])],
      }));
      await flush();
    }
  }

  async function claim(): Promise<PushClaim | null> {
    const startedAt = signOuts;
    try {
      return await nameRow(() => startedAt !== signOuts);
    } catch {
      return null;
    }
  }

  async function register(): Promise<void> {
    // Side by side: a delete names an old id, so it never touches the new row.
    await Promise.allSettled([flush(), registerNow()]);
  }

  async function release(): Promise<void> {
    signOuts += 1;
    try {
      await update((from) => ({
        id: null,
        pending: from.id === null ? from.pending : [...from.pending, from.id],
      }));
    } catch {
      // The phone's storage refused the write. The flush below still tries the delete.
    }
    await inTime(
      () => flush(),
      deps.releaseTimeoutMs ?? DEFAULT_RELEASE_TIMEOUT_MS
    ).catch(() => null);
  }

  return { claim, flush, register, release };
}

/**
 * The answer of `work`, or a rejection after `timeoutMs`. The signal then stops the request,
 * so it cannot reach the api later and take the phone back from the next user.
 */
async function inTime<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(controller.signal),
      // oxlint-disable-next-line promise/avoid-new -- setTimeout has no promise form in React Native
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`No answer in ${timeoutMs} ms.`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
