import { ErrorState } from "@repo/ui/blocks/shell/error-state";
import { errors } from "@repo/ui/content/errors";

// A signed-in app's router default error component: what any route shows when its loader
// throws, for example when the api answers 500. The app's src/main.tsx sets it as
// `defaultErrorComponent`, so a module page gets an error state without writing one. It
// renders inside the page frame, because it replaces the <Outlet /> the frame wraps.
//
// The props repeat the router's `ErrorComponentProps` shape so the shell imports no router.
// A loader can throw anything, and only a real Error has a message worth showing, so
// anything else shows the description alone.

/** The two router error props the component reads. */
export interface RouteErrorProps {
  error: unknown;
  reset: () => void;
}

export function RouteError({ error, reset }: RouteErrorProps) {
  return (
    <ErrorState
      code={errors.renderFailure.code}
      title={errors.renderFailure.title}
      description={errors.renderFailure.description}
      detail={error instanceof Error ? error.message : undefined}
      primaryAction={{ label: errors.renderFailure.retryLabel, onClick: reset }}
      secondaryAction={{ label: errors.renderFailure.homeLabel, href: "/" }}
    />
  );
}
