import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { RefreshCwIcon } from "lucide-react";

import { PageHeader } from "@repo/ui/blocks/shell/page-header";
import { Button } from "@repo/ui/components/shell/button";
import {
  Card,
  CardAction,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@repo/ui/components/shell/card";
import { Skeleton } from "@repo/ui/components/shell/skeleton";
import { StatusPill } from "@repo/ui/components/shell/status-pill";
import { PageBody } from "@repo/ui/containers/shell/page-body";

import { api } from "@admin/lib/api";

// The System settings page: the api's health, from `GET /health`.
//
// The convention every admin screen follows, written once here so a feature module can
// copy it: describe the request as `queryOptions(...)`, prefetch it in the route's
// `loader`, read it in the component with `useQuery`, and invalidate it by key.
//
// `queryOptions` is what ties those three together. The key and the fetcher are declared
// in one object, so the loader, the component and any invalidation elsewhere in the app
// cannot drift apart the way three hand-written `queryKey` arrays would.
//
// The fetcher throws on a non-2xx answer on purpose. `fetch` resolves a 500 like any
// other response, so without the check a failed request would land in the cache as data
// and the screen would render an error body as if it were health.
const healthQuery = queryOptions({
  queryKey: ["health"],
  queryFn: async () => {
    const res = await api.health.$get();
    if (!res.ok) {
      throw new Error(`The api answered ${res.status}.`);
    }
    // Typed from apps/api's route chain, not asserted here. Change what
    // src/routes/health.ts returns and this call site is where the compiler complains.
    return res.json();
  },
});

// The loader starts the request and does not await it. `prefetchQuery` never throws, so a
// down api cannot hold the first paint: the card shows its skeleton, then the answer.
export const Route = createFileRoute("/system")({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(healthQuery);
  },
  component: System,
});

function HealthCard() {
  const queryClient = useQueryClient();
  const health = useQuery(healthQuery);
  const status = health.data?.status;

  let state;
  if (health.isPending) {
    state = <Skeleton className="h-5 w-20" />;
  } else if (health.isError) {
    state = <StatusPill label="Unreachable" tone="bad" />;
  } else if (status === "ok") {
    state = <StatusPill label="Healthy" tone="ok" />;
  } else {
    // "ok" is the one healthy answer; anything else is worth a second look.
    state = <StatusPill label={status ?? "Unknown"} tone="warn" />;
  }

  let note;
  if (health.isPending) {
    note = "Checking…";
  } else if (health.isError) {
    note = "The api did not answer /health. Retry, or check the api logs.";
  } else {
    note = `Checked ${new Date(health.dataUpdatedAt).toLocaleString()}`;
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Health</CardTitle>
        <CardAction>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Check the api again"
            loading={health.isFetching}
            // Invalidation, not `refetch()`: marking the key stale refreshes every screen
            // holding it, and it is the same call a mutation's `onSuccess` makes.
            onClick={() =>
              queryClient.invalidateQueries({ queryKey: healthQuery.queryKey })
            }
          >
            <RefreshCwIcon />
          </Button>
        </CardAction>
      </CardHeader>
      <CardPanel className="flex flex-col gap-3 pt-0">
        <dl
          className="border-border grid grid-cols-[8rem_1fr] items-center border-y py-2.5 text-sm"
          aria-busy={health.isPending}
        >
          <dt className="font-medium">API</dt>
          <dd role={health.isError ? "alert" : undefined}>{state}</dd>
        </dl>
        <p className="text-muted-foreground text-xs">{note}</p>
      </CardPanel>
    </Card>
  );
}

function System() {
  return (
    <>
      <PageHeader
        title="System"
        description="Service health for this deployment."
      />
      <PageBody>
        <HealthCard />
      </PageBody>
    </>
  );
}
