// The pure half of the Notifications tab: the age beside each row, and what a mark-read and
// a next page do to the list. It has no React in it, so a test loads it as it is.

/** The fields of a `GET /notifications` row that this file touches. */
export interface ListRow {
  id: string;
  read: boolean;
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * How old a row is, in the few characters a phone has room for: "now", "2m", "1h",
 * "Yesterday", "3d", then the date. A day here is a calendar day in the phone's time zone. A
 * time in the future reads "now", and one that does not parse reads as nothing.
 */
export function shortAge(at: string, now: Date): string {
  const then = new Date(at);
  const seconds = Math.floor((now.getTime() - then.getTime()) / 1000);
  if (Number.isNaN(seconds)) {
    return "";
  }
  if (seconds < MINUTE) {
    return "now";
  }
  if (seconds < HOUR) {
    return `${Math.floor(seconds / MINUTE)}m`;
  }
  const days = calendarDays(then, now);
  if (days === 0) {
    return `${Math.floor(seconds / HOUR)}h`;
  }
  if (days === 1) {
    return "Yesterday";
  }
  if (days < 7) {
    return `${days}d`;
  }
  return then.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(then.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

function calendarDays(from: Date, to: Date): number {
  // Rounded, because a day with a clock change has 23 or 25 hours.
  return Math.round(
    (startOfDay(to).getTime() - startOfDay(from).getTime()) / (DAY * 1000)
  );
}

function startOfDay(at: Date): Date {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate());
}

/** The list with one row shown as read. */
export function withRead<T extends ListRow>(
  rows: readonly T[],
  id: string
): T[] {
  return rows.map((row) => (row.id === id ? { ...row, read: true } : row));
}

/** The list with the next page after it. A row that is there already stays once. */
export function withPage<T extends ListRow>(
  rows: readonly T[],
  page: readonly T[]
): T[] {
  const known = new Set(rows.map((row) => row.id));
  return [...rows, ...page.filter((row) => !known.has(row.id))];
}
