import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { ErrorBanner } from "@mobile/components/error-banner";
import { Icon } from "@mobile/components/icon";
import { Screen } from "@mobile/components/screen";
import { Button } from "@mobile/components/ui/button";
import { Skeleton } from "@mobile/components/ui/skeleton";
import { Text } from "@mobile/components/ui/text";
import { api } from "@mobile/lib/api";
import { shortAge, withPage, withRead } from "@mobile/lib/notification-list";
import { cn } from "@mobile/lib/utils";

async function fetchPage(cursor?: string) {
  const response = await api.notifications.$get({
    query: cursor === undefined ? {} : { cursor },
  });
  if (!response.ok) {
    throw new Error(`The api answered ${response.status}.`);
  }
  return response.json();
}

type Row = Awaited<ReturnType<typeof fetchPage>>["notifications"][number];

/** Mark one row read on the api. The answer is whether it worked. */
async function markRead(id: string): Promise<boolean> {
  try {
    const response = await api.notifications[":id"].read.$post({
      param: { id },
    });
    return response.ok;
  } catch {
    return false;
  }
}

function ListSkeleton() {
  return (
    <View className="gap-6">
      {["first", "second", "third"].map((key) => (
        <View key={key} className="gap-2">
          <Skeleton className="h-5 w-3/5" />
          <Skeleton className="h-4 w-4/5" />
        </View>
      ))}
    </View>
  );
}

function EmptyState() {
  return (
    <View className="items-center gap-2 pt-32">
      <Icon name="bell" size={40} className="text-foreground" />
      <Text className="text-foreground pt-4 text-lg font-semibold">
        No notifications yet
      </Text>
      <Text variant="muted" className="text-center">
        We’ll let you know when something happens.
      </Text>
    </View>
  );
}

function NotificationRow({
  row,
  age,
  onOpen,
}: {
  row: Row;
  age: string;
  onOpen: (row: Row) => void;
}) {
  return (
    <Pressable
      role="button"
      aria-label={`${row.read ? "" : "Unread. "}${row.title}`}
      className="border-border active:bg-accent min-h-12 flex-row gap-3 border-b py-4"
      onPress={() => {
        onOpen(row);
      }}
    >
      {row.read ? null : (
        <View className="bg-foreground mt-2 size-2.5 rounded-full" />
      )}
      <View className="flex-1 gap-1">
        <View className="flex-row justify-between gap-3">
          <Text className={cn("flex-1", row.read ? "" : "font-semibold")}>
            {row.title}
          </Text>
          <Text variant="muted">{age}</Text>
        </View>
        {row.body === null ? null : <Text variant="muted">{row.body}</Text>}
      </View>
    </Pressable>
  );
}

/**
 * The signed-in user's notifications, newest first. A tap on a row marks it read. A tap on a
 * push opens this screen with `?open=<id>`, which marks that one read.
 */
export default function Notifications() {
  const router = useRouter();
  const { open } = useLocalSearchParams<{ open?: string }>();
  const [rows, setRows] = useState<Row[] | null>(null);
  /** When the list was loaded, which the ages count from. */
  const [loadedAt, setLoadedAt] = useState(() => new Date());
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Only the newest load may write the list: a slow one that ends late holds old rows.
  const loadCount = useRef(0);

  const reload = useCallback(async () => {
    loadCount.current += 1;
    const load = loadCount.current;
    try {
      const page = await fetchPage();
      if (load === loadCount.current) {
        setRows(page.notifications);
        setLoadedAt(new Date());
        setCursor(page.nextCursor);
        setError(null);
      }
    } catch {
      if (load === loadCount.current) {
        setError("Your notifications could not be loaded.");
      }
    }
  }, []);

  // Each visit is a fresh look, so a notification that came since the last one is there.
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload])
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    // Cleared first, so a later tap on the same push runs this again.
    router.setParams({ open: undefined });
    void markRead(open).then(reload);
  }, [open, reload, router]);

  async function openRow(row: Row) {
    if (row.read) {
      return;
    }
    setRows((shown) => withRead(shown ?? [], row.id));
    if (!(await markRead(row.id))) {
      await reload();
      setError("The notification could not be marked read.");
    }
  }

  async function loadMore() {
    if (cursor === null) {
      return;
    }
    const load = loadCount.current;
    setLoadingMore(true);
    try {
      const page = await fetchPage(cursor);
      if (load === loadCount.current) {
        setRows((shown) => withPage(shown ?? [], page.notifications));
        setCursor(page.nextCursor);
        setError(null);
      }
    } catch {
      setError("More notifications could not be loaded.");
    }
    setLoadingMore(false);
  }

  let content = <ListSkeleton />;
  if (rows !== null) {
    content =
      rows.length === 0 ? (
        <EmptyState />
      ) : (
        <View>
          {rows.map((row) => (
            <NotificationRow
              key={row.id}
              row={row}
              age={shortAge(row.createdAt, loadedAt)}
              onOpen={openRow}
            />
          ))}
        </View>
      );
  }

  return (
    <Screen>
      <Text className="text-foreground text-3xl font-bold">Notifications</Text>
      {error ? <ErrorBanner message={error} /> : null}
      {rows === null && error ? (
        <Button
          variant="outline"
          size="lg"
          className="h-12 rounded-lg sm:h-12"
          onPress={() => {
            setError(null);
            void reload();
          }}
        >
          <Text>Try again</Text>
        </Button>
      ) : (
        content
      )}
      {cursor === null ? null : (
        <Button
          variant="outline"
          size="lg"
          className="h-12 rounded-lg sm:h-12"
          aria-busy={loadingMore}
          disabled={loadingMore}
          onPress={loadMore}
        >
          {loadingMore ? <ActivityIndicator size="small" /> : null}
          <Text>Load more</Text>
        </Button>
      )}
    </Screen>
  );
}
