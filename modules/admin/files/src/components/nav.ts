// The shell's navigation data, and the two rules that read it. app-shell.tsx hands it to
// the sidebar in @repo/ui, which renders every area's groups. It lives in its own module
// rather than in app-shell.tsx so the rules below stay unit-testable without React.
//
// It is a .ts file, not .tsx: nothing here renders, and being JSX-free is what lets the
// tool repo unit-test `navCount` and `areaFor` directly.
//
// Dropping src/routes/<feature>.tsx is enough to make a screen reachable — the router
// plugin wires it up with no patch. Adding it to NAV_AREAS below is the separate, optional
// step that puts it in the sidebar.

import type { NavigateOptions } from "@tanstack/react-router";
import {
  GaugeIcon,
  HistoryIcon,
  LayoutDashboardIcon,
  SettingsIcon,
  UsersIcon,
} from "lucide-react";
import { adminNav } from "./nav.generated";

// The `to` values are checked against the generated route tree (`NavTargets` below), so a
// nav entry pointing at a route that does not exist fails `pnpm typecheck` instead of
// 404-ing at runtime. A row may name a concrete path of a route with a param: `/cms/blog`
// passes because `/cms/$collection` exists. That is
// the reason this list is written out rather than derived from the router at runtime, and
// the reason it is `as const`: widening `to` to `string` would take the check away.
//
// Shape, one area per top-level destination:
//
//   { label, to, icon, count?, groups: [{ label, items: [{ to, label, icon, count?, shortcut?,
//     quickAction? }] }] }
//
// `shortcut` is the row's key sequence, `G` then a letter, written with a space: "G U".
// Pick the letter by hand and never derive it from the label, so "Users" and a later
// "Usage" cannot collide. components/commands.ts turns each row into a "Go to" command
// that carries it, and components/commands.test.ts fails on two rows with one shortcut.
// It binds only when the `command` module is installed; without it the key does nothing.
//
// `quickAction` lists the row on the dashboard: `true` shows its label, a string shows that
// text in its place ("Find a user"). components/quick-actions.ts sets the list's order.
//
// The Settings row stands for every page in ./settings.ts, and is active on each of them.
//
// Every group label is one of NAV_GROUPS, and the sidebar shows the groups in that order.
// A row that names another group fails typecheck, so a new group is a change to the list.
//
// The seed ships one area, "Admin". The sidebar lists every area's groups
// in order, and the area's label is the first step of the header's page path; nothing
// else has to change for a second area.
/**
 * The sidebar groups, in the order the sidebar shows them. A nav row names one of these;
 * a new group is an edit to this list, never a label of a row's own.
 */
export const NAV_GROUPS = [
  "Work",
  "People",
  "Shop",
  "Payments",
  "Content",
  "Messaging",
  "Team",
] as const;

export type NavGroupLabel = (typeof NAV_GROUPS)[number];

/** The Settings row, the last row of the last group whatever the installed rows add. */
const SETTINGS_PATH = "/settings";

const SHIPPED_AREAS = [
  {
    label: "Admin",
    to: "/",
    icon: LayoutDashboardIcon,
    groups: [
      {
        label: "Work",
        items: [
          { to: "/", label: "Dashboard", icon: GaugeIcon, shortcut: "G O" },
        ],
      },
      {
        label: "People",
        items: [
          {
            to: "/users",
            label: "Users",
            icon: UsersIcon,
            shortcut: "G U",
            quickAction: "Find a user",
          },
        ],
      },
      {
        label: "Team",
        items: [
          {
            to: "/activity",
            label: "Activity",
            icon: HistoryIcon,
            shortcut: "G A",
            quickAction: "See activity",
          },
          { to: SETTINGS_PATH, label: "Settings", icon: SettingsIcon },
        ],
      },
    ],
  },
] as const;

// Every area: the rows above, then the rows of the installed modules from
// `./nav.generated.ts`, which the CLI writes on every run. A row of your own goes in a
// group above, or after the spread as \`{ area, group, to, label, icon }\`.
export const NAV_AREAS = withRows(SHIPPED_AREAS, [...adminNav]);

export type NavAreas = typeof NAV_AREAS;
export type NavArea = NavAreas[number];
export type NavGroup = NavArea["groups"][number];
export type NavItem = NavGroup["items"][number];

/** Every route path the generated tree holds, such as "/users" or "/cms/$collection". */
type RoutePath = Exclude<NonNullable<NavigateOptions["to"]>, "." | "..">;

/** A route path with each `$param` segment widened to any segment. */
type Concrete<P extends string> = P extends `${infer Head}$${infer Rest}`
  ? Rest extends `${string}/${infer Tail}`
    ? `${Head}${string}/${Concrete<Tail>}`
    : `${Head}${string}`
  : P;

/** Every path a nav row may point at: a route of the tree, its params filled in. */
export type NavPath = Concrete<RoutePath>;

type Checked<T extends NavPath> = T;

/** The check itself. A row whose `to` matches no route makes this line fail typecheck. */
export type NavTargets = Checked<NavArea["to"] | NavItem["to"]>;

/**
 * The optional count on an area or a nav row.
 *
 * Read it through this helper rather than `entry.count`. NAV_AREAS is `as const`, which is
 * what keeps every `to` a literal the router can check — and it also means an entry that
 * omits `count` has no such key on its type at all. A parameter with an optional `count`
 * accepts both shapes and still rejects a wrong one.
 *
 * `label` is in the signature to carry that check, not because the count needs it. A
 * parameter whose every property is optional is a "weak type", and TypeScript rejects an
 * argument sharing no property with it — which is exactly the countless entry this helper
 * exists for. One required property both shapes already have settles it.
 */
export function navCount(entry: {
  readonly label: string;
  readonly count?: number;
}): number | undefined {
  return entry.count;
}

/**
 * The optional key sequence on a nav row, read the way `navCount` reads a count and for
 * the same reason: a row that omits `shortcut` has no such key on its `as const` type.
 */
export function navShortcut(entry: {
  readonly label: string;
  readonly shortcut?: string;
}): string | undefined {
  return entry.shortcut;
}

/**
 * The area a path belongs to: the one whose `to` is the longest prefix of the path.
 *
 * Longest prefix, not first match, because "/" prefixes everything — an area at "/reports"
 * has to beat the root area for "/reports/weekly". A path under no area at all falls back
 * to the first, so the shell always has an area to name.
 */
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
