import type { QueryClient } from "@tanstack/react-query";
import {
  Outlet,
  createRootRouteWithContext,
  redirect,
} from "@tanstack/react-router";
import type { ErrorComponentProps } from "@tanstack/react-router";

import { ErrorState } from "@repo/ui/blocks/shell/error-state";
import { Toaster } from "@repo/ui/components/sonner";
import { PageFrame } from "@repo/ui/containers/shell/page-frame";
import { errors } from "@repo/ui/content/errors";

import { AppShell } from "@app/components/app-shell";
import { loadSession } from "@app/lib/auth";
import { AUTH_PATHS } from "@app/lib/redirect";

// The one guard for the whole app. Every route but the auth screens (`AUTH_PATHS` in
// `src/lib/redirect.ts`) needs a session; any signed-in account passes. A screen that
// needs a role checks it itself, and the api checks it again on every call, so hiding a
// screen is never the only gate.

/**
 * What every route's `beforeLoad` and `loader` is handed. `src/main.tsx` supplies the value
 * when it creates the router.
 */
export interface AppRouterContext {
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<AppRouterContext>()({
  beforeLoad: async ({ location }) => {
    const session = await loadSession();
    const onAuthPage = AUTH_PATHS.has(location.pathname);

    if (!session) {
      if (onAuthPage) {
        return { session: null };
      }
      // `redirect` carries the page the visitor asked for. The sign-in screen narrows it to
      // a path on this origin before it navigates there (`src/lib/redirect.ts`).
      throw redirect({
        to: "/sign-in",
        search: { redirect: location.href },
      });
    }

    // A signed-in visitor has no business on the auth screens.
    if (onAuthPage) {
      throw redirect({ to: "/" });
    }

    return { session };
  },
  component: RootLayout,
  errorComponent: RootError,
  notFoundComponent: RootNotFound,
});

// The Toaster sits above both branches, so a screen and the auth screens can each raise a
// toast through `notify` from @repo/ui/lib/notify, and a toast outlives the switch from
// one branch to the other.
function RootLayout() {
  return (
    <>
      <RootContent />
      <Toaster position="bottom-right" />
    </>
  );
}

function RootContent() {
  const { session } = Route.useRouteContext();

  // The auth screens render bare, centred on the shell canvas.
  if (!session) {
    return (
      <main className="bg-sidebar auth-pattern flex min-h-dvh items-center justify-center p-4">
        <Outlet />
      </main>
    );
  }

  return (
    <AppShell session={session}>
      <PageFrame>
        <Outlet />
      </PageFrame>
    </AppShell>
  );
}

function RootNotFound() {
  return (
    <ErrorState
      code={errors.notFound.code}
      title={errors.notFound.title}
      description={errors.notFound.description}
      primaryAction={{ label: errors.notFound.homeLabel, href: "/" }}
    />
  );
}

function RootError({ error, reset }: ErrorComponentProps) {
  return (
    <ErrorState
      code={errors.renderFailure.code}
      title={errors.renderFailure.title}
      description={errors.renderFailure.description}
      detail={error instanceof Error ? error.message : undefined}
      primaryAction={{ label: errors.renderFailure.retryLabel, onClick: reset }}
      secondaryAction={{ label: errors.renderFailure.homeLabel, href: "/" }}
      className="min-h-dvh"
    />
  );
}
