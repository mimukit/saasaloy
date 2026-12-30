import { config } from "@repo/config";
import {
  insertNotification,
  isOptedOut,
} from "@repo/db/repositories/notifications";
import { notificationChannels } from "./notification-channels.generated";
import { isAppPath } from "./notification-href";
import type { Db } from "@repo/db/client";

// The one function the rest of the api calls to tell a user something happened:
//
//   await withDb(c, (db) =>
//     notify(db, {
//       userId: session.user.id,
//       category: "account",
//       title: "Your password was changed",
//       href: "/settings",
//     })
//   );
//
// It stores rendered text. Write the title and body the user should read, in full; the
// page shows them as they are and never rewords an old row.
//
// A bad call throws rather than writing nothing quietly, because every rule below is a
// bug in the caller that a test should catch: a category the config does not list, an
// empty title, or a link that leaves the app.

export interface NotifyInput {
  /** The user who reads it. Always the recipient, never the actor. */
  userId: string;
  /** A category id from `config.notification.categories`. */
  category: string;
  /** The line the menu and the page show in bold. Must not be blank. */
  title: string;
  /** An optional second line. */
  body?: string;
  /** An app-relative path the row opens when clicked, such as `/settings/billing`. */
  href?: string;
}

/** The notification `notify` wrote, as a channel gets it. */
export interface WrittenNotification {
  id: string;
  userId: string;
  category: string;
  title: string;
  body: string | null;
  /** The path in `apps/app` the row opens. */
  href: string | null;
}

/**
 * Carries a written notification further than the app, such as to the user's phone. A
 * module adds one as a `notification.channels` row, and the CLI writes the rows into
 * `./notification-channels.generated.ts`. It runs only for a notification that was written,
 * so never for a category the user turned off.
 */
export type NotificationChannel = (
  db: Db,
  notification: WrittenNotification
) => Promise<void>;

/** One of your own goes after the spread. */
const CHANNELS: readonly NotificationChannel[] = [...notificationChannels];

/** What `notify` did: wrote a row with this id, or skipped it for an opt-out. */
export type NotifyResult =
  | { readonly written: true; readonly id: string }
  | { readonly written: false; readonly reason: "opted_out" };

/**
 * Write one notification, unless the user turned its category off.
 *
 * A required category is always written. Throws on an unknown category, a blank title, or
 * an `href` that is not an app-relative path (see `./notification-href.ts`).
 */
export async function notify(
  db: Db,
  input: NotifyInput
): Promise<NotifyResult> {
  const category = config.notification.categories.find(
    (candidate) => candidate.id === input.category
  );
  if (!category) {
    const known = config.notification.categories
      .map((candidate) => candidate.id)
      .join(", ");
    throw new Error(
      `notify: unknown category "${input.category}". Add it to config.notification.categories in packages/config/src/project.ts, or use one of: ${known}.`
    );
  }
  const title = input.title.trim();
  if (title.length === 0) {
    throw new Error(
      "notify: the title is empty. Pass the text the user reads."
    );
  }
  if (input.href !== undefined && !isAppPath(input.href)) {
    throw new Error(
      `notify: href "${input.href}" is not an app-relative path. Pass a path that starts with "/" and not "//", such as "/settings".`
    );
  }

  if (!category.required && (await isOptedOut(db, input.userId, category.id))) {
    return { reason: "opted_out", written: false };
  }

  const row = {
    // A blank body is no body, so the page draws no empty second line.
    body: input.body?.trim() ? input.body : null,
    category: category.id,
    href: input.href ?? null,
    title,
    userId: input.userId,
  };
  const id = await insertNotification(db, row);
  for (const channel of CHANNELS) {
    await channel(db, { ...row, id });
  }
  return { id, written: true };
}
