import { HouseIcon, LayoutGridIcon, SettingsIcon } from "lucide-react";

import { config } from "@repo/config";
import { appNav } from "./nav.generated";

// The shell's navigation data. app-shell.tsx hands it to the sidebar in @repo/ui, which
// renders every area's groups. It is a .ts file because nothing here renders.
//
// Dropping src/routes/<screen>.tsx is enough to make a screen reachable: the router plugin
// wires it up with no patch. Adding it to NAV_AREAS below is the separate step that puts
// it in the sidebar. See "Add a screen" in the saasaloy-app skill.
//
// The `to` values are checked against the generated route tree, so an entry that names a
// route that does not exist fails `pnpm typecheck` instead of 404-ing at runtime. That is
// why the list is written out and `as const`: widening `to` to `string` drops the check.
//
// Shape, one area per top-level destination:
//
//   { label, to, icon, groups: [{ label, items: [{ to, label, icon, shortcut?,
//     quickAction? }] }] }
//
// `shortcut` is the row's key sequence, `G` then a letter, written with a space: "G H".
// Pick the letter by hand and never derive it from the label, so two rows that start
// with one letter cannot collide. components/commands.ts turns each row into a "Go to"
// command that carries it, and components/commands.test.ts fails on two rows with one
// shortcut. It binds only when the `command` module is installed.
//
// `quickAction` lists the row on the dashboard: `true` shows its label, a string shows that
// text in its place ("Open notifications"). components/quick-actions.ts sets the order.
//
// The area label is the product name, not "Admin": it is the first step of the header's
// page path. The scaffold ships two rows, Home and Settings. The Settings row stands for
// every page in ./settings.ts, and is active on each of them.
//
// Every group label is one of NAV_GROUPS, and the sidebar shows the groups in that order.
// A row that names another group fails typecheck, so a new group is a change to the list.
/**
 * The sidebar groups, in the order the sidebar shows them. A nav row names one of these;
 * a new group is an edit to this list, never a label of a row's own.
 */
export const NAV_GROUPS = ["Work", "Workspace", "Account"] as const;

export type NavGroupLabel = (typeof NAV_GROUPS)[number];

/** The Settings row, the last row of the last group whatever the installed rows add. */
const SETTINGS_PATH = "/settings";

const SHIPPED_AREAS = [
  {
    label: config.app.name,
    to: "/",
    icon: LayoutGridIcon,
    groups: [
      {
        label: "Work",
        items: [{ to: "/", label: "Home", icon: HouseIcon, shortcut: "G H" }],
      },
      {
        label: "Account",
        items: [{ to: SETTINGS_PATH, label: "Settings", icon: SettingsIcon }],
      },
    ],
  },
] as const;

// Every area: the rows above, then the rows of the installed modules from
// `./nav.generated.ts`, which the CLI writes on every run. A row of your own goes in a
// group above, or after the spread as \`{ area, group, to, label, icon }\`.
export const NAV_AREAS = withRows(SHIPPED_AREAS, [...appNav]);

export type NavAreas = typeof NAV_AREAS;
export type NavArea = NavAreas[number];
export type NavGroup = NavArea["groups"][number];
export type NavItem = NavGroup["items"][number];

/**
 * The optional key sequence on a nav row. A row that omits `shortcut` has no such key on
 * its `as const` type, so read it through this helper rather than `item.shortcut`. The
 * required `label` keeps the parameter from being a weak type that rejects such a row.
 */
export function navShortcut(entry: {
  readonly label: string;
  readonly shortcut?: string;
}): string | undefined {
  return entry.shortcut;
}

/** The area whose `to` is the longest prefix of the pathname, or the first area. */
export function areaFor(pathname: string): NavArea {
  return (
    NAV_AREAS.filter((candidate) => pathname.startsWith(candidate.to)).toSorted(
      (left, right) => right.to.length - left.to.length
    )[0] ?? NAV_AREAS[0]
  );
}

/** A row of `./nav.generated.ts`: a nav item, and the area and the group it goes into. */
interface NavRow {
  /** The `to` of the area. */
  readonly area: string;
  /** The label of the group, one of NAV_GROUPS. */
  readonly group: NavGroupLabel;
  readonly to: string;
  readonly label: string;
}

/** The shipped shape `withRows` reads: areas, each holding labelled groups of items. */
interface ShippedArea {
  readonly to: string;
  readonly groups: readonly {
    readonly label: NavGroupLabel;
    readonly items: readonly object[];
  }[];
}

/** A row without its placement: the nav item it becomes. */
type RowItem<R> = R extends unknown ? Omit<R, "area" | "group"> : never;

/** The items of a group type, as a union. */
type ItemOf<G> = G extends { readonly items: readonly (infer I)[] } ? I : never;

/** The areas with every row's item added to the item type of each group. */
type WithRows<A extends readonly ShippedArea[], R> = {
  readonly [K in keyof A]: Omit<A[K], "groups"> & {
    readonly groups: readonly {
      readonly label: string;
      readonly items: readonly (ItemOf<A[K]["groups"][number]> | RowItem<R>)[];
    }[];
  };
};

/**
 * The shipped areas with each row added to the group its `area` and `group` name, in the
 * order the rows come. Groups follow NAV_GROUPS, and the Settings row ends the last one.
 * A row whose area or group does not exist throws, so a typo fails the first test that
 * loads the nav.
 */
export function withRows<
  const A extends readonly ShippedArea[],
  const R extends readonly NavRow[],
>(areas: A, rows: R): WithRows<A, R[number]> {
  const merged = areas.map((area) => ({
    ...area,
    groups: area.groups.map((group) => ({ ...group, items: [...group.items] })),
  }));
  for (const { area: to, group: label, ...item } of rows) {
    const area = merged.find((candidate) => candidate.to === to);
    if (area === undefined) {
      throw new Error(
        `The nav row ${item.to} names the area ${to}, and NAV_AREAS has no area with that \`to\`.`
      );
    }
    if (!NAV_GROUPS.includes(label)) {
      throw new Error(
        `The nav row ${item.to} names the group ${label}, and NAV_GROUPS has no such group.`
      );
    }
    let group = area.groups.find((candidate) => candidate.label === label);
    if (group === undefined) {
      group = { items: [], label };
      area.groups.push(group);
    }
    group.items.push(item);
  }
  for (const area of merged) {
    area.groups.sort(
      (left, right) =>
        NAV_GROUPS.indexOf(left.label) - NAV_GROUPS.indexOf(right.label)
    );
    const settings = area.groups
      .flatMap((group) => group.items)
      .find((item) => "to" in item && item.to === SETTINGS_PATH);
    if (settings !== undefined) {
      for (const group of area.groups) {
        group.items = group.items.filter((item) => item !== settings);
      }
      area.groups.at(-1)?.items.push(settings);
    }
  }
  return merged as unknown as WithRows<A, R[number]>;
}
