// Where a page of the WebView may go. An address is compared by its parsed origin, never by
// its first characters: `https://app.x.com.evil.example` starts with `https://app.x.com`.
//
// It imports nothing, so a test loads it as it is.

/** `inside` the WebView, in the phone's own `browser` or app, or not at all. */
export type NavigationChoice = "inside" | "browser" | "refuse";

export interface NavigationRules {
  /** The origin of `apps/app`. */
  origin: string;
  /** Other origins that may load inside, with no bridge. */
  navigationOrigins: readonly string[];
}

const WEB = new Set(["http:", "https:"]);

/** Other schemes the phone may open. `intent:` and the rest can start any app, so they stay out. */
const PHONE = new Set(["mailto:", "sms:", "tel:"]);

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** Whether `url` is a web address on exactly `origin`. */
export function isOrigin(url: string, origin: string): boolean {
  const parsed = parse(url);
  return (
    parsed !== null && WEB.has(parsed.protocol) && parsed.origin === origin
  );
}

export function chooseNavigation(
  url: string,
  { navigationOrigins, origin }: NavigationRules
): NavigationChoice {
  // The empty page a WebView starts on, and a frame with inline content.
  if (url === "about:blank" || url === "about:srcdoc") {
    return "inside";
  }
  if (
    [origin, ...navigationOrigins].some((allowed) => isOrigin(url, allowed))
  ) {
    return "inside";
  }
  const protocol = parse(url)?.protocol ?? "";
  return WEB.has(protocol) || PHONE.has(protocol) ? "browser" : "refuse";
}

/**
 * The choice for one `onShouldStartLoadWithRequest` event. iOS asks for each iframe too, and
 * an iframe gets no token, so it may load anything. Android sends no `isTopFrame`, and does
 * not ask for the web address of an iframe, so a missing flag is the page itself.
 */
export function chooseRequest(
  { isTopFrame, url }: { isTopFrame?: boolean; url: string },
  rules: NavigationRules
): NavigationChoice {
  return isTopFrame === false ? "inside" : chooseNavigation(url, rules);
}

/** The address of `path` on `origin`. A path that leaves the origin gives the home page. */
export function pageUrl(origin: string, path = "/"): string {
  const home = `${origin}/`;
  if (!path.startsWith("/")) {
    return home;
  }
  try {
    const url = new URL(path, home);
    return url.origin === origin ? url.href : home;
  } catch {
    return home;
  }
}
