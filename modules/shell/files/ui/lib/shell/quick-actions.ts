import type { LucideIcon } from "lucide-react";

// The dashboard's quick actions, free of React so a test can call it; the type import
// above is erased. An app builds its rows with `quickActionRows`, and the dashboard block
// adds the commands the `command` module marks and puts every action in the app's order.

/**
 * One quick action. A row of the app's own data opens `to`; a command runs instead. `key`
 * names the action in the app's order list: a row's `to` or a command's `id`.
 */
export interface QuickAction {
  readonly key: string;
  readonly label: string;
  readonly icon?: LucideIcon;
  /** The key sequence, as a command writes it: "G U". */
  readonly shortcut?: string;
  readonly to?: string;
  readonly run?: () => void;
}

/** A row that may be a quick action: a nav row, a settings row, or an action row. */
export interface QuickActionSource {
  readonly to: string;
  readonly label: string;
  readonly icon?: LucideIcon;
  readonly shortcut?: string;
  readonly quickAction?: true | string;
}

/** The label a quick action shows: its own text, or the row's label for `true`. */
export function quickActionLabel(
  label: string,
  quickAction: true | string
): string {
  return quickAction === true ? label : quickAction;
}

/** The quick actions among `rows`, in their order. */
export function quickActionRows(
  rows: readonly QuickActionSource[]
): QuickAction[] {
  return rows.flatMap(({ to, label, icon, shortcut, quickAction }) =>
    quickAction === undefined
      ? []
      : [
          {
            key: to,
            label: quickActionLabel(label, quickAction),
            icon,
            shortcut,
            to,
          },
        ]
  );
}

/**
 * `actions` with each key `order` lists first, in the list's order, and the rest after
 * in theirs. A key `order` names that no action holds is skipped, so the list may name an
 * action of a module the project has not installed.
 */
export function orderQuickActions(
  actions: readonly QuickAction[],
  order: readonly string[]
): QuickAction[] {
  const rank = (action: QuickAction) => {
    const index = order.indexOf(action.key);
    return index === -1 ? order.length : index;
  };
  return actions.toSorted((left, right) => rank(left) - rank(right));
}
