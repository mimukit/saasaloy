// The page actions: palette commands that open a page with no sidebar row of its own, such
// as "Add a product" at `/shop/products/new`. components/commands.ts gives each row a
// command, and a row marked `quickAction` shows on the dashboard.
//
// Shape of a row: { to, label, icon, group, shortcut?, quickAction? }. `group` is the
// palette group the command sits in. `shortcut` is its key sequence, such as "C P", and
// components/commands.test.ts fails on two commands with one shortcut. `quickAction` is
// `true` to show the label on the dashboard, or the text to show in its place.

import type { CommandGroup } from "@repo/ui/lib/shell/commands";
import type { LucideIcon } from "lucide-react";

import type { NavPath } from "./nav";
import { adminActions } from "./actions.generated";

/**
 * A page action. A row whose `to` matches no route, or whose `group` is not a palette
 * group, fails typecheck on ACTIONS below.
 */
export interface ActionItem {
  readonly area: string;
  readonly group: CommandGroup;
  readonly to: NavPath;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly shortcut?: string;
  readonly quickAction?: true | string;
}

// The rows of the installed modules come from `./actions.generated.ts`, which the CLI
// writes on every run. A row of your own goes after the spread. The annotation keeps the
// row type when no installed module declares an action and the table is empty.
export const ACTIONS: readonly ActionItem[] = [...adminActions];
