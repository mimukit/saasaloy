import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { auth, forgetSession } from "@app/lib/auth";

/**
 * Sign out, then send the visitor to /sign-in. The shell's account menu calls it.
 *
 * The order matters: the cookie goes first, then the cached session, then the root guard
 * runs again with nothing cached. Skipping `forgetSession()` would let the guard read the
 * old session from memory and keep the shell open.
 *
 * A failed call leaves the visitor signed in and says so. It never pretends the sign-out
 * worked, because the cookie would still open the app on the next load. `signOut`
 * resolves `false` then, so a caller with no menu to show `error` in, such as the command
 * palette, reports it on its own.
 */
/** What a failed sign-out says, in the account menu and in the palette's toast. */
export const SIGN_OUT_FAILED =
  "Could not reach the api, so you are still signed in. Try again.";

export function useSignOut() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signOut(): Promise<boolean> {
    setPending(true);
    setError(null);
    let signedOut = true;
    try {
      await auth.signOut();
      forgetSession();
      await router.invalidate();
      await router.navigate({ to: "/sign-in" });
      // Last, when the shell and its observers are gone: drop every cached query, so the
      // next account to sign in on this tab never sees this one's rows or counts.
      queryClient.clear();
    } catch {
      signedOut = false;
      setError(SIGN_OUT_FAILED);
    }

    // Not a `finally` block: the React Compiler cannot lower one.
    setPending(false);
    return signedOut;
  }

  return { pending, error, signOut };
}
