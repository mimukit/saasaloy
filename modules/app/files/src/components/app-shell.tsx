import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import type { LinkProps } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import { useEffect, useMemo } from "react";
import type { ReactNode } from "react";

import {
  applyThemeChoice,
  currentThemeChoice,
} from "@repo/ui/blocks/shell/theme-toggle";
import { SettingsLayout } from "@repo/ui/containers/shell/settings-layout";
import { ShellLayout } from "@repo/ui/containers/shell/shell-layout";
import type { ShellLinkProps } from "@repo/ui/containers/shell/shell-nav";
import { notify } from "@repo/ui/lib/notify";
import { useCommands } from "@repo/ui/lib/shell/commands";
import { initialsOf } from "@repo/ui/lib/shell/initials";
import { recordIcon } from "@repo/ui/lib/shell/record-icon";
import type { IconRow } from "@repo/ui/lib/shell/record-icon";
import { RecordSearchContext } from "@repo/ui/lib/shell/record-search";
import type { RecordSearch } from "@repo/ui/lib/shell/record-search";
import { onRestoredPage } from "@repo/ui/lib/shell/restored-page";

import { appCommands } from "@app/components/commands";
import { NAV_AREAS, areaFor } from "@app/components/nav";
import { NAV_COUNTS } from "@app/components/nav-counts";
import { SEARCH_SOURCES } from "@app/components/search-sources";
import { SETTINGS, settingsFor } from "@app/components/settings";
import { shellExtensions } from "@app/components/shell-extensions";
import { SIGN_OUT_FAILED, useSignOut } from "@app/components/use-sign-out";
import { API_CREDENTIALS } from "@app/lib/api";
import { apiBaseUrl } from "@app/lib/auth";
import type { AppSession } from "@app/lib/auth";
import { contactOf } from "@app/lib/contact";
import { navCountQuery } from "@app/lib/nav-count";

// The app's frame: the `shell` layout with this app's nav, its session and its sign-out.
// The shell owns the markup and holds no auth logic; this file hands it the data. The live
// counts some rows show come from ./nav-counts.ts, which a module extends with an
// `app.navCounts` row. The record lists the command palette searches come from
// ./search-sources.ts, which a module extends with an `app.searchSources` row.

/** The sidebar row that stands for every settings page. */
const SETTINGS_PATH = "/settings";

/** The router's `aria-current` on an inactive link: unset. */
const NOT_CURRENT = {};

/** The settings row's look on every settings page, where the router sees no match. */
const SETTINGS_CURRENT = { "aria-current": "page" } as const;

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
    signal,
  });
}

/**
 * The link the shell renders for every nav entry. TanStack Router sets aria-current on the
 * active link, which is the attribute the shell styles. The cast is the one place a nav
 * `to` loses its route typing; NAV_AREAS is already checked against the route tree.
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
 * The live counts for every NAV_COUNTS entry, keyed by the row's `to`.
 *
 * One query per entry, from `navCountQuery` in src/lib/nav-count.ts, under `["nav-count", to]`, so a page that changes a count
 * invalidates its own key after the mutation and the badge follows with no reload.
 * TanStack Query refetches on every window focus and does not run the interval in a hidden
 * tab.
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
    queries: NAV_COUNTS.map((source) => navCountQuery(source)),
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
function AppCommands({ signOut }: { signOut: () => Promise<boolean> }) {
  const navigate = useNavigate();
  useCommands(
    appCommands({
      navigate: (to) => {
        void navigate({ to });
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
  session: AppSession;
  children: ReactNode;
}) {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  const signOut = useSignOut();
  const counts = useNavCounts();

  // A name is optional at sign-up in Better Auth's schema, so fall back to the email. A
  // phone sign-up's email is a placeholder, so `contactOf` shows its phone instead.
  const contact = contactOf(session.user.email);
  const name = session.user.name || contact;

  // A settings page sits in the Settings frame, and its path reads "Settings / <page>".
  const settings = settingsFor(pathname);
  const navigate = useNavigate();

  // A result's `to` may carry a search string, so it goes in as `href`.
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

  return (
    <RecordSearchContext value={recordSearch}>
      <ShellLayout
        areas={NAV_AREAS}
        area={areaFor(pathname)}
        currentPath={pathname}
        link={ShellNavLink}
        account={{ name, email: contact, initials: initialsOf(name) }}
        signOut={signOut}
        extensions={shellExtensions}
        counts={counts}
        // The product name stands alone in the sidebar. `admin` shows "Admin" under it.
        subtitle={null}
        trail={settings === undefined ? undefined : [{ label: settings.label }]}
        // Plain text: the sidebar row is the link to Settings, and a link here would carry
        // the sidebar row's aria-current too.
        root={settings === undefined ? undefined : { label: "Settings" }}
      >
        <AppCommands signOut={signOut.signOut} />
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
      </ShellLayout>
    </RecordSearchContext>
  );
}
