import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { pushDevices } from "../schema/push-devices";
import type { Db } from "../client";

// Every query the `push_devices` table takes. The file is the privacy boundary of the
// capability: a token belongs to one user, and a send reads only the rows of its recipient.

export interface NewPushDevice {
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
 * Register a phone for this user and answer with its row id. A token that is already there
 * moves to this user in the same statement, so there is no moment with two owners. The id
 * changes with the session: a sign-out that ended with no network deletes its old id later,
 * and that must not remove the row of the sign-in that came after it.
 */
export async function registerPushDevice(
  db: Db,
  input: NewPushDevice,
  at: Date = new Date()
): Promise<string> {
  const id = crypto.randomUUID();
  const [row] = await db
    .insert(pushDevices)
    .values({ ...input, createdAt: at, id, updatedAt: at })
    .onConflictDoUpdate({
      set: {
        id: sql`case when ${pushDevices.sessionId} = ${input.sessionId} then ${pushDevices.id} else ${id} end`,
        platform: input.platform,
        provider: input.provider,
        sessionId: input.sessionId,
        updatedAt: at,
        userId: input.userId,
      },
      target: pushDevices.token,
    })
    .returning({ id: pushDevices.id });
  if (!row) {
    throw new Error("registerPushDevice: the database returned no row.");
  }
  return row.id;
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
