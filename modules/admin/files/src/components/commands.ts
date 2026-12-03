import { LogOutIcon, MonitorIcon, MoonIcon, SunIcon } from "lucide-react";

import type { Command } from "@repo/ui/lib/shell/commands";
import type { Theme } from "@repo/ui/lib/theme";

// Relative, not `@admin/components/nav`: commands.test.ts loads this file under
// `node --test`, and that runner resolves no workspace alias.
import { ACTIONS } from "./actions";
import type { ActionItem } from "./actions";
import { NAV_AREAS, navShortcut } from "./nav";
import type { NavItem } from "./nav";
import { SETTINGS } from "./settings";
import type { SettingsItem } from "./settings";

// The admin app's own commands: one "Go to …" per NAV_AREAS row and per SETTINGS row, one
// per ACTIONS row under its own label, sign out, and the three theme choices.
// app-shell.tsx declares them in the `global` scope through `useCommands`, and a page
// declares its own in the `route` scope (see routes/users.tsx).
//
// With no `command` module installed, nothing reads them, and the app behaves as it did.
// With it, each one is a palette row, and a row's `shortcut` is its key binding.
//
// The builder is pure on purpose. It takes the side effects and the theme reader as arguments and
// imports no router, no session and no DOM, so commands.test.ts can walk NAV_AREAS and
// check that every row has a command and that no two shortcuts are equal.

/** The side effects the commands call. app-shell.tsx passes the real ones in. */
export interface AdminCommandActions {
  navigate: (to: NavItem["to"] | SettingsItem["to"] | ActionItem["to"]) => void;
  signOut: () => void;
  setTheme: (theme: Theme) => void;
  /** The theme choice in use now, read when the palette renders its "Current" mark. */
  currentTheme: () => Theme;
}

/** "Recent signups" → "recent-signups", the tail of a "Go to" command id. */
export function commandSlug(label: string): string {
  return label
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "");
}

/** Where a "Go to" row comes from: the sidebar or the Settings frame. */
export type GoToSource = "nav" | "settings";

/**
 * The id of a row's "Go to" command. A settings row's id carries `settings-`, because a
 * module may name a settings page after its own sidebar row ("Notifications").
 */
export function goToId(
  label: string,
  source: GoToSource
): `${string}.${string}` {
  const prefix = source === "settings" ? "go-to-settings-" : "go-to-";
  return `admin.${prefix}${commandSlug(label)}`;
}

const THEMES: readonly {
  value: Theme;
  label: string;
  icon: Command["icon"];
}[] = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "System", icon: MonitorIcon },
];

export function adminCommands({
  navigate,
  signOut,
  setTheme,
  currentTheme,
}: AdminCommandActions): Command[] {
  // Annotated, because two groups hold two different tuple types and `flatMap` would
  // otherwise infer its element type from the first one alone.
  const rows: readonly {
    item: NavItem | SettingsItem;
    source: GoToSource;
  }[] = [
    ...NAV_AREAS.flatMap((area) =>
      area.groups.flatMap((group): readonly NavItem[] => group.items)
    ).map((item) => ({ item, source: "nav" as const })),
    ...SETTINGS.map((item) => ({ item, source: "settings" as const })),
  ];

  const goTo = rows.map(({ item, source }): Command => ({
    id: goToId(item.label, source),
    title: `Go to ${item.label}`,
    group: "navigation",
    icon: item.icon,
    shortcut: navShortcut(item),
    run: () => {
      navigate(item.to);
    },
  }));

  const actions = ACTIONS.map((action): Command => ({
    id: `admin.${commandSlug(action.label)}`,
    title: action.label,
    group: action.group,
    icon: action.icon,
    shortcut: navShortcut(action),
    run: () => {
      navigate(action.to);
    },
  }));

  const themes = THEMES.map(({ value, label, icon }): Command => ({
    id: `admin.theme-${value}`,
    title: `Theme: ${label}`,
    group: "preferences",
    keywords: ["appearance", "color scheme"],
    icon,
    active: () => currentTheme() === value,
    run: () => {
      setTheme(value);
    },
  }));

  return [
    ...goTo,
    ...actions,
    {
      id: "admin.sign-out",
      title: "Sign out",
      group: "actions",
      keywords: ["log out"],
      icon: LogOutIcon,
      run: () => {
        signOut();
      },
    },
    ...themes,
  ];
}
