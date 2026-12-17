import { useRouter } from "@tanstack/react-router";
import { LogOutIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@repo/ui/components/shell/button";

import { auth, forgetSession } from "@admin/lib/auth";

// Sign-out is the one control several surfaces need: the sidebar's account menu has it, and
// so does the access-denied panel a signed-in non-admin lands on. The order of operations
// lives in this one hook so those surfaces share it rather than each re-deriving it.
//
// That order matters. The server clears the httpOnly cookie, then the cached session is
// dropped, and only then does the router re-run the root guard. Invalidating first would
// re-run `beforeLoad` against the stale cache and put the user straight back where they were.
//
// It is a hook rather than only a button because the sidebar renders sign-out as a menu item.
// A menu's own item element carries the roving focus and the keyboard handling, so a button
// smuggled inside it would be unreachable by keyboard.
/** What a failed sign-out says, in the account menu and in the palette's toast. */
export const SIGN_OUT_FAILED =
  "Could not reach the api, so you are still signed in. Try again.";

export function useSignOut() {
  const router = useRouter();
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
      await router.navigate({ to: "/login" });
    } catch {
      // `signOut()` rejects rather than resolving with an error when the request never
      // reaches the api. Say so: the session is still live, and a silent no-op on a
      // sign-out button reads like the click was lost.
      signedOut = false;
      setError(SIGN_OUT_FAILED);
    }

    // Not a `finally` block: the React Compiler cannot lower one, so it bails out of the
    // whole component. The `catch` above is unconditional and nothing returns early, so
    // control always reaches here.
    setPending(false);
    // `false` lets a caller with no place for `error`, such as the command palette, report
    // the failure on its own.
    return signedOut;
  }

  return { pending, error, signOut };
}

// The standalone control, for a surface with no menu to hang the action off.
export function SignOutButton({
  variant = "ghost",
}: {
  variant?: "ghost" | "outline";
}) {
  const { pending, error, signOut } = useSignOut();

  return (
    <div className="flex flex-col gap-2">
      <Button variant={variant} size="sm" loading={pending} onClick={signOut}>
        <LogOutIcon />
        {pending ? "Signing out…" : "Sign out"}
      </Button>

      {error ? (
        <p role="alert" className="text-destructive-foreground text-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}
