import * as Application from "expo-application";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { CardRow } from "@mobile/components/card-row";
import { Screen } from "@mobile/components/screen";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@mobile/components/ui/card";
import { Skeleton } from "@mobile/components/ui/skeleton";
import { Text } from "@mobile/components/ui/text";
import { api, fetchMinBuild } from "@mobile/lib/api";
import { useSession } from "@mobile/lib/session";

interface ApiFacts {
  status: string;
  minBuild: number | null;
}

/** The api facts the home screen shows, or `null` when the api cannot be reached. */
async function loadFacts(): Promise<ApiFacts | null> {
  try {
    const response = await api.health.$get();
    if (!response.ok) {
      return null;
    }
    return {
      status: "All systems operational",
      minBuild: await fetchMinBuild(),
    };
  } catch {
    return null;
  }
}

function HomeSkeleton() {
  return (
    <>
      <Skeleton className="h-9 w-3/5" />
      <View className="border-border gap-3 rounded-xl border p-5">
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-4 w-3/5" />
        <Skeleton className="h-4 w-1/2" />
      </View>
      <View className="border-border gap-3 rounded-xl border p-5">
        <Skeleton className="h-6 w-2/5" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-full" />
      </View>
    </>
  );
}

/** The signed-in home: the account, and facts read through the typed api client. */
export default function Home() {
  const { session } = useSession();
  const [facts, setFacts] = useState<ApiFacts | null | undefined>();

  useEffect(() => {
    let active = true;
    void loadFacts().then((loaded) => {
      if (active) {
        setFacts(loaded);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  if (!session || facts === undefined) {
    return (
      <Screen>
        <HomeSkeleton />
      </Screen>
    );
  }

  const firstName = session.user.name.split(" ")[0] ?? session.user.name;
  const memberSince = new Date(session.user.createdAt).toLocaleDateString(
    undefined,
    { year: "numeric", month: "short", day: "numeric" }
  );
  return (
    <Screen>
      <Text className="text-foreground text-3xl font-bold">
        Welcome back, {firstName}
      </Text>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Your account</CardTitle>
        </CardHeader>
        <CardContent className="gap-2">
          <Text variant="muted">{session.user.email}</Text>
          <Text variant="muted">Member since {memberSince}</Text>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">From the api</CardTitle>
        </CardHeader>
        <CardContent>
          {facts ? (
            <>
              <CardRow first label="Status" value={facts.status} />
              <CardRow
                label="Minimum build"
                value={
                  facts.minBuild === null ? "Unknown" : String(facts.minBuild)
                }
              />
              <CardRow
                label="This build"
                value={Application.nativeBuildVersion ?? "Development"}
              />
            </>
          ) : (
            <Text variant="muted">
              The api cannot be reached. Check the connection and open the app
              again.
            </Text>
          )}
        </CardContent>
      </Card>
    </Screen>
  );
}
