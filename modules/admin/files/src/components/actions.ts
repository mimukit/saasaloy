// The page actions: palette commands that open a page with no sidebar row of its own, such
// as "Add a product" at `/shop/products/new`. components/commands.ts gives each row a
// command, and a row marked `quickAction` shows on the dashboard.
//
// Shape of a row: { to, label, icon, group, shortcut?, quickAction? }. `group` is the
// palette group the command sits in. `shortcut` is its key sequence, such as "C P", and
// components/commands.test.ts fails on two commands with one shortcut. `quickAction` is
// `true` to show the label on the dashboard, or the text to show in its place.

import type { CommandGroup } from "@repo/ui/lib/shell/commands";

import type { NavPath } from "./nav";
import { adminActions } from "./actions.generated";

// The rows of the installed modules come from `./actions.generated.ts`, which the CLI
// writes on every run. A row of your own goes after the spread.
export const ACTIONS = [...adminActions] as const;

export type ActionItem = (typeof ACTIONS)[number];

type Checked<T extends NavPath> = T;

/** A row whose `to` matches no route makes this line fail typecheck, as in ./nav.ts. */
export type ActionTargets = Checked<ActionItem["to"]>;

type CheckedGroup<T extends CommandGroup> = T;

/** A row whose `group` is not a palette group makes this line fail typecheck. */
export type ActionGroups = CheckedGroup<ActionItem["group"]>;
