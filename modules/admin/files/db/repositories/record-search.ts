import { asc, ilike, or } from "drizzle-orm";
import type { Db } from "../client";
import { users } from "../schema/auth";

// The admin's record search: the `ilike` pattern every search source builds its query
// from, and the users source's one query. `ecommerce` and `cms` import the pattern for
// their own sources.

/**
 * A pattern that finds `text` anywhere in a value, with `%`, `_` and `\` in `text`
 * matching themselves. The backslash is the default escape character of Postgres `ilike`.
 */
export function containsPattern(text: string): string {
  return `%${text.replaceAll(/[\\%_]/g, (match) => `\\${match}`)}%`;
}

/** A user a search found: what the palette row shows. */
export interface UserMatch {
  id: string;
  name: string;
  email: string;
}

/** The start of a phone number as a screen shows it, `+` and digits. */
const SHOWN_PHONE = /^\+(\d+)$/;

/**
 * Up to `limit` users whose name or email holds `text`, in any case, by name. A phone
 * sign-up's email is the placeholder `<digits>@phone.invalid`, and the screens show it as
 * `+<digits>`, so a text in that form also matches the placeholder's digits.
 */
export async function searchUsers(
  db: Db,
  text: string,
  limit: number
): Promise<UserMatch[]> {
  const pattern = containsPattern(text);
  const digits = SHOWN_PHONE.exec(text)?.[1];
  return db
    .select({ email: users.email, id: users.id, name: users.name })
    .from(users)
    .where(
      or(
        ilike(users.name, pattern),
        ilike(users.email, pattern),
        digits === undefined
          ? undefined
          : ilike(users.email, `${digits}%@phone.invalid`)
      )
    )
    .orderBy(asc(users.name), asc(users.id))
    .limit(limit);
}
