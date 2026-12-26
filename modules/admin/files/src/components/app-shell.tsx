import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import type { LinkProps } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { AttentionMenu } from "@repo/ui/blocks/shell/attention-menu";
import {
  applyThemeChoice,
  currentThemeChoice,
} from "@repo/ui/blocks/shell/theme-toggle";
import { SettingsLayout } from "@repo/ui/containers/shell/settings-layout";
import { ShellLayout } from "@repo/ui/containers/shell/shell-layout";
import type { ShellLinkProps } from "@repo/ui/containers/shell/shell-nav";
import { notify } from "@repo/ui/lib/notify";
import { attentionRows } from "@repo/ui/lib/shell/attention";
import type { AttentionSource } from "@repo/ui/lib/shell/attention";
import { useCommands } from "@repo/ui/lib/shell/commands";
import { initialsOf } from "@repo/ui/lib/shell/initials";
import { recordIcon } from "@repo/ui/lib/shell/record-icon";
import type { IconRow } from "@repo/ui/lib/shell/record-icon";
import { RecordSearchContext } from "@repo/ui/lib/shell/record-search";
import type { RecordSearch } from "@repo/ui/lib/shell/record-search";
import { onRestoredPage } from "@repo/ui/lib/shell/restored-page";

import { adminCommands } from "@admin/components/commands";
import { NAV_AREAS, areaFor } from "@admin/components/nav";
import { NAV_COUNTS } from "@admin/components/nav-counts";
import { PageTrailContext } from "@admin/components/page-trail";
import { SEARCH_SOURCES } from "@admin/components/search-sources";
import type { PageTrailStep } from "@admin/components/page-trail";
import { SETTINGS, settingsFor } from "@admin/components/settings";
import { shellExtensions } from "@admin/components/shell-extensions";
import { SIGN_OUT_FAILED, useSignOut } from "@admin/components/sign-out-button";
import { rootWrappers } from "@admin/extend/root";
import type { AdminSession } from "@admin/lib/auth";
import { API_CREDENTIALS, API_HEADERS } from "@admin/lib/api";
import { apiBaseUrl } from "@admin/lib/auth";
import { contactOf } from "@admin/lib/contact";
import { navCountQuery } from "@admin/lib/nav-count";

// The router and session side of the shell. The layout itself lives in @repo/ui as
// ShellLayout, which imports no router and no session; this file is where both are
// read and handed in.
//
// NAV_AREAS, its types, and the two rules that read it live in ./nav.ts, which is the
// one file to edit to add a screen. The live counts some rows show come from
// ./nav-counts.ts, which a module extends with an `admin.navCounts` row. The same counts
// feed the "Needs attention" menu in the header, so a module that adds a count gets a row
// there too, with no second row. The record lists the command palette searches come from
// ./search-sources.ts, which a module extends with an `admin.searchSources` row.

/** The sidebar row that stands for every settings page. */
const SETTINGS_PATH = "/settings";

/** The router's `aria-current` on an inactive link: unset. */
const NOT_CURRENT = {};

/** The settings row's look on every settings page, where the router sees no match. */
const SETTINGS_CURRENT = { "aria-current": "page" } as const;

/**
 * The link the shell renders for every nav entry. TanStack Router sets aria-current on
 * the active link, which is the attribute the shell styles.
 *
 * The cast is the one place a nav `to` loses its route typing. NAV_AREAS is already
 * checked against the route tree, and the shell only ever hands back a `to` it read
 * from NAV_AREAS.
 */
export function ShellNavLink({ to, exact, ...props }: ShellLinkProps) {
  const inSettings = useRouterState({
    select: (state) => settingsFor(state.location.pathname) !== undefined,
  });
  return (
    <Link
      {...props}
      to={to as LinkProps["to"]}
      activeOptions={{ exact }}
      // A settings page keeps its own path, so the router never matches `/settings` there.
      inactiveProps={
        to === SETTINGS_PATH && inSettings ? SETTINGS_CURRENT : NOT_CURRENT
      }
    />
  );
}

/** The rows of the Settings frame, in the shape the shell reads. */
const SETTINGS_ITEMS = SETTINGS.map(({ to, label, icon, group }) => ({
  to,
  label,
  icon,
  section: group,
}));

/**
 * Wraps `children` in each of the project's root wrappers, the first entry outermost.
 * The list lives in src/extend/root.tsx, a seed file the project owns, so a provider the
 * project adds there needs no edit to this file or to src/routes/__root.tsx.
 */
function RootWrappers({ children }: { children: ReactNode }) {
  let tree = children;
  for (const Wrapper of rootWrappers.toReversed()) {
    tree = <Wrapper>{tree}</Wrapper>;
  }
  return tree;
}

/** The words of the "Needs attention" menu. */
const ATTENTION_WORDS = {
  title: "Needs attention",
  empty: "Nothing waits for you.",
} as const;

/**
 * A nav row as the attention menu reads it. NAV_AREAS is `as const`, so each group's
 * `items` is a tuple type of its own, and a module that adds a group adds one more. This
 * is the shape they share.
 */
interface NavRow {
  readonly to: string;
  readonly label: string;
}

/**
 * The queues the "Needs attention" menu offers: every NAV_COUNTS entry, in its order, with
 * the label of the nav row whose `to` matches. An entry with no nav row has no label to
 * show, so the menu leaves it out.
 */
const ATTENTION_SOURCES: readonly AttentionSource[] = NAV_COUNTS.flatMap(
  ({ to }) => {
    const label = NAV_AREAS.flatMap((area) =>
      area.groups.flatMap((group): readonly NavRow[] => group.items)
    ).find((item) => item.to === to)?.label;
    return label === undefined ? [] : [{ to, label }];
  }
);

/** The nav rows a record result takes its icon from, through `recordIcon`. */
const NAV_ICON_ROWS: readonly IconRow<LucideIcon>[] = NAV_AREAS.flatMap(
  (area) =>
    area.groups.flatMap((group): readonly IconRow<LucideIcon>[] => group.items)
);

/**
 * One record search request. Plain `fetch` for the reason `fetchNavCount` gives: a source's
 * `path` is data a module's table row wrote, with no route type to call it through.
 */
function searchRequest(path: string, signal: AbortSignal): Promise<Response> {
  return fetch(`${apiBaseUrl}${path}`, {
    credentials: API_CREDENTIALS,
    headers: API_HEADERS,
    signal,
  });
}

/**
 * The live counts for every NAV_COUNTS entry, keyed by the row's `to`.
 *
 * One query per entry under `["nav-count", to]`, so a page that changes a count
 * invalidates its own key after the mutation and the badge follows with no reload.
 * TanStack Query refetches on window focus and does not run the interval in a hidden tab.
 * A query with no data yet maps to `undefined`, "not known", so the row keeps its static
 * count; a query that failed after a success still holds its last `data`.
 *
 * A page the browser restores from its back-forward cache fires `pageshow` with
 * `persisted` set and no focus event, so that event invalidates every nav count too.
 */
function useNavCounts(): Record<string, number | undefined> {
  const queryClient = useQueryClient();
  useEffect(
    () =>
      onRestoredPage(() => {
        void queryClient.invalidateQueries({ queryKey: ["nav-count"] });
      }),
    [queryClient]
  );

  return useQueries({
    queries: NAV_COUNTS.map(navCountQuery),
    combine: (results) =>
      Object.fromEntries(
        NAV_COUNTS.map(({ to }, index) => [to, results[index]?.data])
      ),
  });
}

/**
 * Declares the app's own commands: Go to each nav row, sign out, and the theme choices.
 * It renders nothing. It sits inside ShellLayout, not in AppShell's own body, because a
 * shell extension's provider wraps the layout: a `useCommands` call in AppShell would run
 * above that provider and register nothing. With no `command` module installed, no
 * provider is mounted and the call does nothing.
 */
function AdminCommands({ signOut }: { signOut: () => Promise<boolean> }) {
  const navigate = useNavigate();
  useCommands(
    adminCommands({
      // Cast for the reason ShellNavLink casts: a nav `to` may be a concrete path of a
      // param route ("/cms/blog"), which nav.ts's `NavTargets` has already checked.
      navigate: (to) => {
        void navigate({ to: to as LinkProps["to"] });
      },
      // The palette closes on run, so the account menu's inline error is out of sight:
      // a failure shows as a toast instead.
      signOut: () => {
        void signOut().then((signedOut) => {
          if (!signedOut) {
            notify.error("Could not sign out", {
              description: SIGN_OUT_FAILED,
            });
          }
        });
      },
      setTheme: (theme) => {
        applyThemeChoice(theme);
      },
      currentTheme: currentThemeChoice,
    }),
    { scope: "global" }
  );
  return null;
}

export function AppShell({
  session,
  children,
}: {
  session: AdminSession;
  children: ReactNode;
}) {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });

  // The same order of operations the sign-out button uses, from the same hook: the
  // server clears the cookie, the cached session is dropped, and only then does the
  // router re-run the root guard.
  const signOut = useSignOut();

  const counts = useNavCounts();
  const attention = attentionRows(ATTENTION_SOURCES, counts);

  // The page path a record screen sets through `usePageTrail`; unset, the shell derives it.
  const [trail, setTrail] = useState<readonly PageTrailStep[] | undefined>();

  const contact = contactOf(session.user.email);
  const name = session.user.name || contact;

  // A settings page sits in the Settings frame, and its path reads "Settings / <page>".
  const settings = settingsFor(pathname);
  const navigate = useNavigate();

  // A result's `to` may carry a search string (`/users?user=…`), so it goes in as `href`.
  const recordSearch = useMemo<RecordSearch>(
    () => ({
      sources: SEARCH_SOURCES,
      request: searchRequest,
      open: (to) => {
        void navigate({ href: to });
      },
      iconFor: (to) => recordIcon(to, NAV_ICON_ROWS),
    }),
    [navigate]
  );

  // The project's root wrappers go around the whole layout, so the sidebar, the header and
  // every page sit inside them. A wrapper here renders only for a signed-in admin.
  return (
    <RootWrappers>
      <RecordSearchContext value={recordSearch}>
        <ShellLayout
          areas={NAV_AREAS}
          // With a single seeded area this always resolves to it, and adding a second area
          // needs no change here.
          area={areaFor(pathname)}
          currentPath={pathname}
          link={ShellNavLink}
          account={{
            name,
            email: contact,
            initials: initialsOf(name),
          }}
          signOut={signOut}
          extensions={shellExtensions}
          counts={counts}
          attention={
            <AttentionMenu
              rows={attention.rows}
              total={attention.total}
              link={ShellNavLink}
              title={ATTENTION_WORDS.title}
              emptyText={ATTENTION_WORDS.empty}
            />
          }
          trail={
            trail ??
            (settings === undefined ? undefined : [{ label: settings.label }])
          }
          // Plain text: the sidebar row is the link to Settings, and a link here would carry
          // the sidebar row's aria-current too.
          root={settings === undefined ? undefined : { label: "Settings" }}
        >
          <AdminCommands signOut={signOut.signOut} />
          <PageTrailContext value={setTrail}>
            {settings === undefined ? (
              children
            ) : (
              <SettingsLayout
                items={SETTINGS_ITEMS}
                current={settings.to}
                link={ShellNavLink}
                onSelect={(to) => {
                  void navigate({ to: to as LinkProps["to"] });
                }}
              >
                {children}
              </SettingsLayout>
            )}
          </PageTrailContext>
        </ShellLayout>
      </RecordSearchContext>
    </RootWrappers>
  );
}
