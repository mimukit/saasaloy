import { and, eq, inArray, lte, ne } from "drizzle-orm";
import { transaction } from "../client";
import { pushDevices } from "../schema/push-devices";
import type { Db } from "../client";

// Every query the `push_devices` table takes. The file is the privacy boundary of the
// capability: a token belongs to one user, and a send reads only the rows of its recipient.

export interface NewPushDevice {
  /** Made by the phone, for this sign-in. */
  id: string;
  userId: string;
  sessionId: string;
  token: string;
  platform: "android" | "ios";
  provider: string;
}

/** A device as a send reads it. */
export interface PushDevice {
  id: string;
  token: string;
}

/**
 * Register a phone for this user. A token that is already there moves to this user in the
 * same statement, so there is no moment with two owners.
 *
 * The phone picks a new `id` for each sign-in. A sign-out that ended with no network deletes
 * its old id later, and that must not remove the row of the sign-in that came after it.
 *
 * Answers `false` when the session ended while the request was on its way.
 */
export async function registerPushDevice(
  db: Db,
  input: NewPushDevice,
  at: Date = new Date()
): Promise<boolean> {
  const { id, platform, provider, sessionId, token, userId } = input;
  try {
    await transaction(db, async (tx) => {
      // The same sign-in with a new token: the old one is dead.
      await tx
        .delete(pushDevices)
        .where(and(eq(pushDevices.id, id), ne(pushDevices.token, token)));
      await tx
        .insert(pushDevices)
        .values({ ...input, createdAt: at, updatedAt: at })
        .onConflictDoUpdate({
          set: { id, platform, provider, sessionId, updatedAt: at, userId },
          target: pushDevices.token,
        });
    });
    return true;
  } catch (error) {
    const code = databaseCode(error);
    if (code === FOREIGN_KEY_VIOLATION) {
      return false;
    }
    // Drizzle puts the query's parameters in its message, and the api logs that message. The
    // token is one of them, so the error stops here, `cause` included.
    // oxlint-disable-next-line preserve-caught-error -- the caught error quotes the token
    throw new Error(
      `registerPushDevice: the database refused the row (${code ?? "no code"}).`
    );
  }
}

const FOREIGN_KEY_VIOLATION = "23503";

/** The Postgres error code, which Drizzle keeps on `cause`. */
function databaseCode(error: unknown): string | undefined {
  for (const candidate of [
    error,
    (error as { cause?: unknown } | null)?.cause,
  ]) {
    const code = (candidate as { code?: unknown } | null | undefined)?.code;
    if (typeof code === "string") {
      return code;
    }
  }
  return undefined;
}

/** Forget one phone. The id is the proof, so there is no user filter; a gone id is a no-op. */
export async function releasePushDevice(db: Db, id: string): Promise<void> {
  await db.delete(pushDevices).where(eq(pushDevices.id, id));
}

/** Whether a push to this user could reach any phone. */
export async function hasPushDevice(db: Db, userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: pushDevices.id })
    .from(pushDevices)
    .where(eq(pushDevices.userId, userId))
    .limit(1);
  return rows.length > 0;
}

/** The user's phones that registered under `provider`. */
export async function listPushDevices(
  db: Db,
  userId: string,
  provider: string
): Promise<PushDevice[]> {
  return db
    .select({ id: pushDevices.id, token: pushDevices.token })
    .from(pushDevices)
    .where(
      and(eq(pushDevices.userId, userId), eq(pushDevices.provider, provider))
    );
}

/**
 * Delete the phones the vendor reported as gone, by row id. `sentAt` is when the refused
 * push went out: a phone that registered after it is alive again and keeps its row.
 */
export async function removeDeadPushDevices(
  db: Db,
  ids: string[],
  sentAt: Date
): Promise<number> {
  if (ids.length === 0) {
    return 0;
  }
  const gone = await db
    .delete(pushDevices)
    .where(
      and(inArray(pushDevices.id, ids), lte(pushDevices.updatedAt, sentAt))
    )
    .returning({ id: pushDevices.id });
  return gone.length;
}
