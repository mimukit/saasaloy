import type Feather from "@expo/vector-icons/Feather";
import type { ComponentProps } from "react";
import { mobileNav } from "./nav.generated";

// The tab bar. Home comes first and Settings last; the tabs of the installed modules sit
// between them, from `./nav.generated.ts`, which the CLI writes on every run. A tab of
// your own goes after the spread.
//
// A tab is two parts: a screen file at `src/app/(tabs)/<name>.tsx`, and a row here or in
// a module's `mobile.nav` table. The screen alone is reachable by a link but has no tab.

/** A Feather glyph name, such as `home` or `bell`. The set lucide-react forked from. */
export type TabIcon = ComponentProps<typeof Feather>["name"];

/** One tab: the screen file's name under `src/app/(tabs)/`, its label and its icon. */
export interface MobileNavItem {
  name: string;
  title: string;
  icon: TabIcon;
}

export const TABS: MobileNavItem[] = [
  { name: "index", title: "Home", icon: "home" },
  ...mobileNav,
  { name: "settings", title: "Settings", icon: "settings" },
];
