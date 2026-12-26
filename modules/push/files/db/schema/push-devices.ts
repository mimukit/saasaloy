import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { sessions, users } from "./auth";

// One row for each phone that takes pushes. A phone is its token: registering a token that
// exists moves the row to the person who signed in last.

// `timestamptz`, for the reason `auth.ts` spells out. `precision: 3`, because the dead-token
// delete compares `updated_at` with a JS `Date`, which holds milliseconds.
const timestamptz = (name: string) =>
  timestamp(name, { mode: "date", precision: 3, withTimezone: true });

export const pushDevices = pgTable(
  "push_devices",
  {
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    /**
     * A random UUID that only the phone's own app is told. It is the proof
     * `DELETE /push/devices/:id` asks for, so it changes with the session.
     */
    id: text("id").primaryKey(),
    /** `android` or `ios`. */
    platform: text("platform").notNull(),
    /** The provider the token was registered under. A send reads only its own rows. */
    provider: text("provider").notNull(),
    /**
     * The session the app registered with. The cascade is what makes a sign-out stop the
     * pushes: a sign-out, a revoked session and a ban all delete the session row.
     */
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    /** The vendor's device token. Whoever holds it can push to the phone. */
    token: text("token").notNull().unique(),
    /** When the app last registered this token, which it does on each launch. */
    updatedAt: timestamptz("updated_at").notNull().defaultNow(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("push_devices_user_id_idx").on(table.userId),
    // A sign-out deletes by session, and Postgres does not index a foreign key by itself.
    index("push_devices_session_id_idx").on(table.sessionId),
  ]
);
