import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { NotificationPreferences } from "@repo/ui/blocks/notification/notification-preferences";
import { toastManager } from "@repo/ui/components/shell/toast";

import { api } from "@app/lib/api";
import { NOTIFICATIONS_KEY } from "@app/lib/notifications";

// The notification preferences with their query and their save. The Notifications page
// shows them in its Preferences tab and the Notifications settings page shows them alone,
// so both read and write one cache entry.

const PREFERENCES_KEY = [...NOTIFICATIONS_KEY, "preferences"] as const;

async function fetchPreferences() {
  const response = await api.notifications.preferences.$get();
  if (!response.ok) {
    throw new Error(`The preferences answered ${response.status}.`);
  }
  return response.json();
}

type PreferencesPayload = Awaited<ReturnType<typeof fetchPreferences>>;

/** The Preferences tab and the Notifications settings page: one switch per category. */
export function NotificationPreferencesPanel() {
  const queryClient = useQueryClient();
  const preferences = useQuery({
    queryFn: fetchPreferences,
    queryKey: PREFERENCES_KEY,
  });

  // The switch moves at once and the save follows. A refused save puts the old value
  // back and says why, so a click never looks like it did nothing.
  const save = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const response = await api.notifications.preferences.$put({
        json: { categories: { [id]: enabled } },
      });
      if (!response.ok) {
        throw new Error(`The api answered ${response.status}.`);
      }
      return response.json();
    },
    onError: (error, _input, previous) => {
      if (previous !== undefined) {
        queryClient.setQueryData(PREFERENCES_KEY, previous);
      }
      toastManager.add({
        description: error.message,
        title: "Could not save your preference",
        type: "error",
      });
    },
    onMutate: async ({ id, enabled }) => {
      await queryClient.cancelQueries({ queryKey: PREFERENCES_KEY });
      const previous =
        queryClient.getQueryData<PreferencesPayload>(PREFERENCES_KEY);
      if (previous !== undefined) {
        queryClient.setQueryData<PreferencesPayload>(PREFERENCES_KEY, {
          categories: previous.categories.map((category) =>
            category.id === id ? { ...category, enabled } : category
          ),
        });
      }
      return previous;
    },
    onSuccess: (body) => {
      queryClient.setQueryData(PREFERENCES_KEY, body);
    },
  });

  let state: "loading" | "error" | "ready" = "ready";
  if (preferences.data === undefined) {
    state = preferences.isError ? "error" : "loading";
  }

  return (
    <NotificationPreferences
      categories={preferences.data?.categories ?? []}
      state={state}
      saving={save.isPending}
      onChange={(id, enabled) => {
        save.mutate({ enabled, id });
      }}
      onRetry={() => {
        void preferences.refetch();
      }}
    />
  );
}
