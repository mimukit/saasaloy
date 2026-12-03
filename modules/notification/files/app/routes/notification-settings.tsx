import { createFileRoute } from "@tanstack/react-router";

import { PageHeader } from "@repo/ui/blocks/shell/page-header";

import { NotificationPreferencesPanel } from "@app/components/notification-preferences-panel";

// The Notifications settings page: which categories reach the person. It is the
// Preferences tab of /notifications on a page of its own, so Settings lists it.
export const Route = createFileRoute("/notification-settings")({
  component: NotificationSettings,
});

function NotificationSettings() {
  return (
    <>
      <PageHeader
        title="Notifications"
        description="Choose which notifications reach you."
      />
      <NotificationPreferencesPanel />
    </>
  );
}
