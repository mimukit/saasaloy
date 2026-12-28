import { nativeApp } from "@app/lib/native-app";
import type { SessionObserver } from "@app/lib/session-observers";
import { reportSession } from "@repo/validators/mobile-webview";
import type { NativeApp } from "@app/lib/native-app";

/** Reports in the order they happened: a sign-out never overtakes the sign-in before it. */
export function createSessionReporter(app: NativeApp): SessionObserver {
  let last: Promise<unknown> = Promise.resolve();
  return async (userId) => {
    const previous = last;
    const report = async () => {
      await previous.catch(() => null);
      if (await app.has(reportSession)) {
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
