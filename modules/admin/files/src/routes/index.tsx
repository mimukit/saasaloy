import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { ArrowRightIcon } from "lucide-react";

import { ErrorState } from "@repo/ui/blocks/shell/error-state";
import { PageHeader } from "@repo/ui/blocks/shell/page-header";
import { Avatar, AvatarFallback } from "@repo/ui/components/shell/avatar";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardPanel,
} from "@repo/ui/components/shell/card";
import { Skeleton } from "@repo/ui/components/shell/skeleton";
import { StatusPill } from "@repo/ui/components/shell/status-pill";
import { PageBody } from "@repo/ui/containers/shell/page-body";
import { PageLayout } from "@repo/ui/containers/shell/page-layout";
import { errors } from "@repo/ui/content/errors";

import { whenLabel } from "@admin/lib/activity";
import { initialsOf } from "@admin/lib/initials";
import { NEWEST_USERS_COUNT, newestUsersQuery } from "@admin/lib/users-query";

// The dashboard at `/`: the user count and the five newest sign-ups, from one request,
// `GET /admin/users?limit=5&sortBy=createdAt&sortDirection=desc`. The api's health is on
// the System settings page. The api sorts and counts: the answer holds the five newest
// rows and `total`, the count of every account, so the overview fetches five rows to
// show five.
// `createFileRoute("/")` is generated from this file's path under src/routes/; the router
// plugin writes the id, so never rename it by hand.
//
// The loader starts the request and does not await it. `prefetchQuery` never throws, so a
// down api cannot hold the first paint or swap the page for an error screen: the page
// paints at once, and each card shows its own skeleton, then its data or its own failure.
// Starting them here rather than on mount still buys the head start `defaultPreload:
// "intent"` gives on hover, and a cached, unexpired entry skips the fetch.
export const Route = createFileRoute("/")({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(newestUsersQuery);
  },
  component: Dashboard,
  errorComponent: DashboardError,
});

/** One line that says a card's request failed, with the error's own message under it. */
function CardFailure({ label, error }: { label: string; error: Error }) {
  return (
    <div className="flex flex-col items-start gap-1.5" role="alert">
      <StatusPill label={label} tone="bad" />
      <p className="text-muted-foreground text-xs">{error.message}</p>
    </div>
  );
}

function UsersCard() {
  const users = useQuery(newestUsersQuery);

  let body;
  if (users.isPending) {
    body = (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton className="h-8 w-24" />
        <Skeleton className="h-3 w-40" />
      </div>
    );
  } else if (users.isError) {
    body = <CardFailure label="Not loaded" error={users.error} />;
  } else {
    body = (
      <div className="flex flex-col gap-1">
        <p className="text-3xl font-semibold tracking-tight tabular-nums">
          {users.data.total.toLocaleString()}
        </p>
        <p className="text-muted-foreground text-xs">
          Every account in this project.
        </p>
      </div>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardDescription>Users</CardDescription>
      </CardHeader>
      <CardPanel className="flex-1 pt-0">{body}</CardPanel>
      <CardFooter>
        <Link
          to="/users"
          className="flex items-center gap-1 text-sm font-medium hover:underline"
        >
          Open users
          <ArrowRightIcon className="size-3.5" />
        </Link>
      </CardFooter>
    </Card>
  );
}

function NewestCard() {
  const users = useQuery(newestUsersQuery);
  // The fetch time, not `Date.now()`, so the render stays pure.
  const now = new Date(users.dataUpdatedAt);

  let body;
  if (users.isPending) {
    body = (
      <ul className="flex flex-col gap-3" aria-busy="true">
        {Array.from({ length: NEWEST_USERS_COUNT }, (_, index) => (
          <li key={index} className="flex items-center gap-3">
            <Skeleton className="size-7 rounded-full" />
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-3 w-20" />
            </div>
          </li>
        ))}
      </ul>
    );
  } else if (users.isError) {
    body = <CardFailure label="Not loaded" error={users.error} />;
  } else if (users.data.users.length === 0) {
    body = (
      <p className="text-muted-foreground text-sm">Nobody has signed up yet.</p>
    );
  } else {
    // The api answers newest first (`sortBy=createdAt&sortDirection=desc`), so the rows
    // render in the order they arrive.
    body = (
      <ul className="flex flex-col gap-3">
        {users.data.users.map((user) => (
          <li key={user.id} className="flex items-center gap-3">
            <Avatar className="size-7">
              <AvatarFallback>{initialsOf(user.name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p
                dir="auto"
                title={user.name}
                className="truncate text-sm font-medium"
              >
                {user.name}
              </p>
              <time
                dateTime={user.createdAt}
                className="text-muted-foreground block text-xs tabular-nums"
              >
                {whenLabel(user.createdAt, now, { withTime: false })}
              </time>
            </div>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardDescription>Newest sign-ups</CardDescription>
      </CardHeader>
      <CardPanel className="pt-0">{body}</CardPanel>
    </Card>
  );
}

function Dashboard() {
  return (
    // No `detail` prop here: the overview has nothing to select, so PageLayout renders a
    // single column. /users is the screen that passes one.
    <PageLayout>
      <PageHeader title="Dashboard" />

      <PageBody>
        {/* Each card owns its own loading and failure. The two cards share one request.
            `grid-cols-1` gives the single column a zero minimum, so a long name truncates
            inside its card instead of widening every card past a phone screen. */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <UsersCard />
          <NewestCard />
        </div>
      </PageBody>
    </PageLayout>
  );
}

// A real render failure, not a down api: the cards above catch every request failure
// themselves, so this boundary only sees a throw from rendering. The retry re-runs the
// match in place.
function DashboardError({ error, reset }: ErrorComponentProps) {
  return (
    <PageLayout>
      <PageHeader title="Dashboard" />
      <ErrorState
        code={errors.renderFailure.code}
        title={errors.renderFailure.title}
        description={errors.renderFailure.description}
        detail={error instanceof Error ? error.message : undefined}
        primaryAction={{
          label: errors.renderFailure.retryLabel,
          onClick: reset,
        }}
        secondaryAction={null}
      />
    </PageLayout>
  );
}
