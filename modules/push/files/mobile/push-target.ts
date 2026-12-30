// What the app does with the data a push carries: `recipientId`, the user the push was sent
// to, `url`, the native screen a tap opens, and for a notification `href`, its page in
// `apps/app`, with `notificationId`.
//
// A push cannot be recalled once the vendor has it, so one can arrive after its recipient
// signed out. The app compares `recipientId` with the signed-in user before it shows a push
// or acts on a tap.

export type PushData = Readonly<Record<string, unknown>> | null | undefined;

/** Whether a push is for the user who is signed in now. */
export function isForUser(data: PushData, userId: string | null): boolean {
  return userId !== null && data?.recipientId === userId;
}

/** A path of the app, or `null`. A full URL is refused: a push never leaves the app. */
function pathOf(value: unknown): string | null {
  return typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.includes("\\")
    ? value
    : null;
}

/** The native screen a push names, or `null`. */
export function screenOf(data: PushData): string | null {
  return pathOf(data?.url);
}

/**
 * What a tap opens in `apps/app`, when that is the app on the screen. A notification carries
 * its own `href` there; a push without one falls back to `url`. `null` when the push is not
 * for `userId` or names no safe path.
 */
export function linkFor(
  data: PushData,
  userId: string | null
): { notificationId: string | null; path: string; userId: string } | null {
  // A full URL in `href` refuses the push, and does not fall through to `url`.
  const path = pathOf(data?.href ?? data?.url);
  if (userId === null || !isForUser(data, userId) || path === null) {
    return null;
  }
  const id = data?.notificationId;
  return { notificationId: typeof id === "string" ? id : null, path, userId };
}
