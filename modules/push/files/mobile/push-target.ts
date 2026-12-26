// What the app does with the data a push carries. The api adds two values: `recipientId`,
// the user the push was sent to, and `url`, the screen a tap opens.
//
// A push cannot be recalled once the vendor has it, so one can arrive after its recipient
// signed out. The app compares `recipientId` with the signed-in user before it shows a push
// or acts on a tap.

export type PushData = Readonly<Record<string, unknown>> | null | undefined;

/** Whether a push is for the user who is signed in now. */
export function isForUser(data: PushData, userId: string | null): boolean {
  return userId !== null && data?.recipientId === userId;
}

/** The screen a push names, or `null`. A full URL is refused: a push never leaves the app. */
export function screenOf(data: PushData): string | null {
  const url = data?.url;
  return typeof url === "string" &&
    url.startsWith("/") &&
    !url.startsWith("//") &&
    !url.includes("\\")
    ? url
    : null;
}
