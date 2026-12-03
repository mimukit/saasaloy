import { createFileRoute, redirect } from "@tanstack/react-router";

import { FIRST_SETTINGS_PATH } from "@admin/components/settings";

// `/settings` has no page of its own: it opens the first settings row. Each settings page
// keeps its own path, so this route holds no layout and no outlet.
export const Route = createFileRoute("/settings")({
  beforeLoad: () => {
    throw redirect({ to: FIRST_SETTINGS_PATH, replace: true });
  },
});
