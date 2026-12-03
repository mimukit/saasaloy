import type { QuickActionSource } from "@repo/ui/lib/shell/quick-actions";

// Relative, not `@admin/components/...`: commands.test.ts loads this file under
// `node --test`, and that runner resolves no workspace alias.
import { ACTIONS } from "./actions";
import { NAV_AREAS } from "./nav";
import { SETTINGS } from "./settings";

// The rows the dashboard's quick actions come from: every NAV_AREAS, SETTINGS and ACTIONS
// row, of which the dashboard shows those marked `quickAction`. It adds the commands a
// module marks, such as the `command` module's "Show all shortcuts", and shows them all in
// QUICK_ACTION_ORDER.

/** Every row that may be a quick action, in nav, settings, then actions order. */
export const QUICK_ACTION_SOURCES: readonly QuickActionSource[] = [
  ...NAV_AREAS.flatMap((area) =>
    area.groups.flatMap((group): readonly QuickActionSource[] => group.items)
  ),
  ...SETTINGS,
  ...ACTIONS,
];

/**
 * The order of the dashboard list, by a row's `to` or a command's id. A key whose module
 * is not installed is skipped, and an action this list does not name goes after the rest.
 */
export const QUICK_ACTION_ORDER: readonly string[] = [
  "/users",
  "/payments",
  "/shop/orders",
  "/shop/products/new",
  "/activity",
  "command.show-shortcuts",
];
