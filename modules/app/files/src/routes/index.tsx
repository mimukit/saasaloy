import { useQueries } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { Dashboard } from "@repo/ui/blocks/shell/dashboard";
import { quickActionRows } from "@repo/ui/lib/shell/quick-actions";

import { ShellNavLink } from "@app/components/app-shell";
import { NAV_COUNTS } from "@app/components/nav-counts";
import {
  QUICK_ACTION_ORDER,
  QUICK_ACTION_SOURCES,
} from "@app/components/quick-actions";
import { navCountQuery } from "@app/lib/nav-count";

// The home screen: the greeting, the box that opens the palette, a chip per queue with
// work in it, and the quick actions. Your first feature adds its own nav row with
// `quickAction`; the `saasaloy-feature` skill builds one end to end.
export const Route = createFileRoute("/")({ component: Home });

const ACTIONS = quickActionRows(QUICK_ACTION_SOURCES);

function Home() {
  // The root guard put the session in the route context, so this screen never fetches it.
  const { session } = Route.useRouteContext();
  // The sidebar runs the same queries, so a chip and its badge share one fetch. A count
  // whose last fetch failed shows no chip: a chip is a call to act, and a stale number
  // would send someone to an empty list.
  const counts = useQueries({
    queries: NAV_COUNTS.map((source) => navCountQuery(source)),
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
      // A blank name greets with no name; an email or a phone number is not a name.
      name={session?.user.name}
      countSources={NAV_COUNTS}
      counts={counts}
      actions={ACTIONS}
      order={QUICK_ACTION_ORDER}
      link={ShellNavLink}
    />
  );
}
