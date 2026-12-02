// The Settings pages: the rows of the second column the Settings frame shows, and the rule
// that finds the row for a path. app-shell.tsx wraps a page in the frame when
// `settingsFor` finds its row, and components/commands.ts gives each row a "Go to" command.
//
// A settings page keeps its own route path (`/flags`, not `/settings/flags`), so a module
// that moves a page in here moves no route file. src/routes/settings.tsx opens the first
// row. A settings page has no sidebar row of its own: the sidebar's Settings row stands
// for all of them.
//
// Shape of a row: { to, label, icon, shortcut?, quickAction?, group }. `group` is the
// heading the row sits under in the column; the headings show only when the rows name two
// or more, so every row ships in "General" and the column is one flat list. `shortcut` and
// `quickAction` work as on a nav row in ./nav.ts.

import { ServerIcon, ShieldIcon } from "lucide-react";

import type { NavPath } from "./nav";
import { adminSettings } from "./settings.generated";

const MEMBERS = {
  area: "/",
  group: "General",
  to: "/members",
  label: "Members",
  icon: ShieldIcon,
  shortcut: "G M",
} as const;

const SYSTEM = {
  area: "/",
  group: "General",
  to: "/system",
  label: "System",
  icon: ServerIcon,
} as const;

// Members first and System last; the rows of the installed modules come from
// `./settings.generated.ts`, which the CLI writes on every run, in their `order`. A row of
// your own goes in this list where you want it.
export const SETTINGS = [MEMBERS, ...adminSettings, SYSTEM] as const;

export type SettingsItem = (typeof SETTINGS)[number];

type Checked<T extends NavPath> = T;

/** A row whose `to` matches no route makes this line fail typecheck, as in ./nav.ts. */
export type SettingsTargets = Checked<SettingsItem["to"]>;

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
