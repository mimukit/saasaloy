import { nativeApp } from "@app/lib/native-app";
import type { SessionObserver } from "@app/lib/session-observers";
import { reportSession } from "@repo/validators/mobile-webview";
import type { NativeApp } from "@app/lib/native-app";

/** A phone that is still starting can miss the first hello, and nothing else reports again. */
const HELLO_ATTEMPTS = 3;

async function knows(app: NativeApp, attempts: number): Promise<boolean> {
  return (
    (await app.has(reportSession)) ||
    (attempts > 1 && (await knows(app, attempts - 1)))
  );
}

/** Reports in the order they happened: a sign-out never overtakes the sign-in before it. */
export function createSessionReporter(app: NativeApp): SessionObserver {
  let last: Promise<unknown> = Promise.resolve();
  return async (userId) => {
    const previous = last;
    const report = async () => {
      await previous.catch(() => null);
      if (await knows(app, HELLO_ATTEMPTS)) {
        await app.call(reportSession, { userId });
      }
    };
    last = report();
    await last;
  };
}

/** Tells the mobile app who is signed in. An `app.sessionObservers` row; a browser ignores it. */
export function webviewSession(): SessionObserver {
  return createSessionReporter(nativeApp);
}
