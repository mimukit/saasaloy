// The Settings pages: the rows of the second column the Settings frame shows, and the rule
// that finds the row for a path. app-shell.tsx wraps a page in the frame when
// `settingsFor` finds its row, and components/commands.ts gives each row a "Go to" command.
//
// A settings page keeps its own route path (`/profile`, not `/settings/profile`), so a
// module that adds a page here moves no route file. src/routes/settings.tsx opens the
// first row. A settings page has no sidebar row of its own: the sidebar's Settings row
// stands for all of them.
//
// Shape of a row: { to, label, icon, shortcut?, quickAction?, group }. `group` is the
// heading the row sits under in the column; the headings show only when the rows name two
// or more, so every row ships in "General" and the column is one flat list. `shortcut` and
// `quickAction` work as on a nav row in ./nav.ts.

import { ShieldIcon, UserIcon } from "lucide-react";

import { appSettings } from "./settings.generated";

const SHIPPED_SETTINGS = [
  {
    area: "/",
    group: "General",
    to: "/profile",
    label: "Profile",
    icon: UserIcon,
    shortcut: "G S",
    quickAction: "Edit your profile",
  },
  {
    area: "/",
    group: "General",
    to: "/security",
    label: "Security",
    icon: ShieldIcon,
  },
] as const;

// Profile and Security first; the rows of the installed modules come from
// `./settings.generated.ts`, which the CLI writes on every run, in their `order`. A row of
// your own goes after the spread.
export const SETTINGS = [...SHIPPED_SETTINGS, ...appSettings] as const;

export type SettingsItem = (typeof SETTINGS)[number];

/** The path `/settings` opens: the first row. */
export const FIRST_SETTINGS_PATH: SettingsItem["to"] = SETTINGS[0].to;

/**
 * The settings row that owns a path, or `undefined` on any other page. A row owns its own
 * path and every path under it, so a record page under a settings page stays in the frame.
 */
export function settingsFor(pathname: string): SettingsItem | undefined {
  return SETTINGS.find(
    (row) => pathname === row.to || pathname.startsWith(`${row.to}/`)
  );
}
