import { resolveDestination as resolveFrom } from "@repo/ui/lib/shell/destination";

export {
  DEFAULT_DESTINATION,
  toInternalPath,
} from "@repo/ui/lib/shell/destination";

// The admin's one auth screen. The root guard sends a signed-in admin straight off it, so a
// destination there would loop.
const AUTH_PATHS = ["/login"];

/**
 * Turns the `redirect` search param the login screen was handed into the path to navigate
 * to after a successful sign-in, or `/`. `isKnownRoute` is the router's route-tree lookup.
 */
export const resolveDestination = (
  value: unknown,
  isKnownRoute: (pathname: string) => boolean
): string => resolveFrom(value, { authPaths: AUTH_PATHS, isKnownRoute });
