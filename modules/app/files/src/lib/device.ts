// The words the Security page shows for a session: "Chrome on macOS". Better Auth stores
// the user agent string it saw at sign-in and nothing parsed, so the page reads it here.
// The rules are a short list on purpose: a name the list does not know reads as the
// fallback, never as a guess.

/** What the Security page shows for one session's user agent. */
export interface DeviceLabel {
  /** "Chrome on macOS", "Safari", "macOS", or "Unknown device". */
  readonly label: string;
  /** True for a phone or a tablet, which the page draws with a phone icon. */
  readonly mobile: boolean;
}

// Order matters: Edge and Opera also say "Chrome", and Chrome also says "Safari".
const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/\bEdg(e|A|iOS)?\//, "Edge"],
  [/\bOPR\//, "Opera"],
  [/\bFirefox\/|\bFxiOS\//, "Firefox"],
  [/\b(Headless)?Chrome\/|\bCriOS\//, "Chrome"],
  [/\bSafari\//, "Safari"],
];

// iOS and Android before macOS and Linux: an iPad says "Mac OS X" and Android says "Linux".
const SYSTEMS: readonly (readonly [RegExp, string, boolean])[] = [
  [/\biPhone|\biPad|\biPod/, "iOS", true],
  [/\bAndroid\b/, "Android", true],
  [/\bWindows\b/, "Windows", false],
  [/\bMac OS X\b|\bMacintosh\b/, "macOS", false],
  [/\bCrOS\b/, "ChromeOS", false],
  [/\bLinux\b/, "Linux", false],
];

export function deviceLabel(userAgent: string | null | undefined): DeviceLabel {
  const agent = userAgent === null || userAgent === undefined ? "" : userAgent;
  const browser = BROWSERS.find(([pattern]) => pattern.test(agent))?.[1];
  const system = SYSTEMS.find(([pattern]) => pattern.test(agent));
  const mobile = system?.[2] ?? false;
  if (browser !== undefined && system !== undefined) {
    return { label: `${browser} on ${system[1]}`, mobile };
  }
  return { label: browser ?? system?.[1] ?? "Unknown device", mobile };
}
