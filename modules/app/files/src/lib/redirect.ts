import { resolveDestination as resolveFrom } from "@repo/ui/lib/shell/destination";

import { appAuthScreens } from "./redirect.generated";

export {
  DEFAULT_DESTINATION,
  toInternalPath,
} from "@repo/ui/lib/shell/destination";

/**
 * The auth screens: the ones an anonymous visitor may open, and the ones a signed-in
 * visitor never returns to. Sending someone back to the sign-in form they just used would
 * look like the sign-in failed. A module that ships its own auth screen adds a row to
 * `./redirect.generated.ts`, which the CLI writes on every run, and both the root guard and
 * `resolveDestination()` read it.
 */
export const AUTH_SCREENS = [
  { path: "/sign-in" },
  { path: "/sign-up" },
  ...appAuthScreens,
];

/** The paths of `AUTH_SCREENS`. */
export const AUTH_PATHS: ReadonlySet<string> = new Set(
  AUTH_SCREENS.map(({ path }) => path)
);

/**
 * Turns the `redirect` search param the sign-in screen was handed into the path to navigate
 * to after a successful sign-in, or `/`. `isKnownRoute` is the router's route-tree lookup.
 */
export const resolveDestination = (
  value: unknown,
  isKnownRoute: (pathname: string) => boolean
): string => resolveFrom(value, { authPaths: AUTH_PATHS, isKnownRoute });
