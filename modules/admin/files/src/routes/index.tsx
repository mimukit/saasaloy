import { useQueries } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { Dashboard } from "@repo/ui/blocks/shell/dashboard";
import { quickActionRows } from "@repo/ui/lib/shell/quick-actions";

import { ShellNavLink } from "@admin/components/app-shell";
import { NAV_COUNTS } from "@admin/components/nav-counts";
import {
  QUICK_ACTION_ORDER,
  QUICK_ACTION_SOURCES,
} from "@admin/components/quick-actions";
import { navCountQuery } from "@admin/lib/nav-count";

// The dashboard at `/`: the greeting, the box that opens the palette, a chip per queue
// with work in it, and the quick actions. The api's health is on the System settings page.
// `createFileRoute("/")` is generated from this file's path under src/routes/; the router
// plugin writes the id, so never rename it by hand.
export const Route = createFileRoute("/")({ component: Home });

const ACTIONS = quickActionRows(QUICK_ACTION_SOURCES);

function Home() {
  const { session } = Route.useRouteContext();
  // The sidebar runs the same queries, so a chip and its badge share one fetch. A count
  // whose last fetch failed shows no chip: a chip is a call to act, and a stale number
  // would send someone to an empty queue.
  const counts = useQueries({
    queries: NAV_COUNTS.map(navCountQuery),
    combine: (results) =>
      Object.fromEntries(
        NAV_COUNTS.map(({ to }, index) => {
          const result = results[index];
          return [to, result?.isSuccess === true ? result.data : undefined];
        })
      ),
  });

  return (
    <Dashboard
      name={session?.user.name}
      countSources={NAV_COUNTS}
      counts={counts}
      actions={ACTIONS}
      order={QUICK_ACTION_ORDER}
      link={ShellNavLink}
    />
  );
}
