import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { LaptopIcon, SmartphoneIcon } from "lucide-react";
import { useState } from "react";

import { PageHeader } from "@repo/ui/blocks/shell/page-header";
import { Button } from "@repo/ui/components/shell/button";
import {
  Card,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@repo/ui/components/shell/card";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "@repo/ui/components/shell/field";
import { PasswordInput } from "@repo/ui/components/shell/password-input";
import { Skeleton } from "@repo/ui/components/shell/skeleton";
import { notify } from "@repo/ui/lib/notify";
import { PageBody } from "@repo/ui/containers/shell/page-body";

import { auth } from "@app/lib/auth";
import { deviceLabel } from "@app/lib/device";

// The Security settings page: the password, and the signed-in sessions.
//
// The password card shows only for an account with a password. An account that signs in
// with a code or a social provider has none to change, and Better Auth's `changePassword`
// would refuse it. `listAccounts` says which kind of account this is.
//
// The sessions card lists every session Better Auth holds for the person, this one first.
// The page shows what the session row stores: the browser, the system and the last use.
// It has no location, because the row has none.

/** The server's `minPasswordLength`, checked here so a short password never leaves the page. */
const MIN_PASSWORD_LENGTH = 12;

const accountsQuery = queryOptions({
  queryKey: ["auth", "accounts"],
  queryFn: async () => {
    const { data, error } = await auth.listAccounts();
    if (error) {
      throw new Error(error.message ?? "The accounts did not load.");
    }
    return data;
  },
});

const sessionsQuery = queryOptions({
  queryKey: ["auth", "sessions"],
  queryFn: async () => {
    const { data, error } = await auth.listSessions();
    if (error) {
      throw new Error(error.message ?? "The sessions did not load.");
    }
    return data;
  },
});

export const Route = createFileRoute("/security")({ component: Security });

function Security() {
  const accounts = useQuery(accountsQuery);
  const hasPassword =
    accounts.data?.some((account) => account.providerId === "credential") ??
    false;

  return (
    <>
      <PageHeader title="Security" />
      <PageBody>
        <div className="flex max-w-3xl flex-col gap-4">
          {hasPassword ? <PasswordCard /> : null}
          <SessionsCard />
        </div>
      </PageBody>
    </>
  );
}

function PasswordCard() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const change = useMutation({
    mutationFn: async () => {
      const { error } = await auth.changePassword({
        currentPassword: current,
        newPassword: next,
      });
      if (error) {
        throw new Error(error.message ?? "The api refused the change.");
      }
    },
    onSuccess: () => {
      setCurrent("");
      setNext("");
      setConfirm("");
      notify.success("Password changed");
    },
    onError: (error) => {
      setProblem(error.message);
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Password</CardTitle>
      </CardHeader>
      <CardPanel className="pt-0">
        <form
          className="flex max-w-md flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (next.length < MIN_PASSWORD_LENGTH) {
              setProblem(
                `Use ${String(MIN_PASSWORD_LENGTH)} or more characters.`
              );
              return;
            }
            if (next !== confirm) {
              setProblem("The two new passwords do not match.");
              return;
            }
            setProblem(null);
            change.mutate();
          }}
        >
          <Field>
            <FieldLabel>Current password</FieldLabel>
            <PasswordInput
              showLabel="Show password"
              hideLabel="Hide password"
              value={current}
              placeholder="Enter your current password"
              autoComplete="current-password"
              required
              onChange={(event) => {
                setCurrent(event.target.value);
              }}
            />
          </Field>
          <Field>
            <FieldLabel>New password</FieldLabel>
            <PasswordInput
              showLabel="Show password"
              hideLabel="Hide password"
              value={next}
              placeholder="Choose a new password"
              autoComplete="new-password"
              required
              onChange={(event) => {
                setNext(event.target.value);
              }}
            />
          </Field>
          <Field>
            <FieldLabel>Confirm new password</FieldLabel>
            <PasswordInput
              showLabel="Show password"
              hideLabel="Hide password"
              value={confirm}
              placeholder="Type the new password again"
              autoComplete="new-password"
              required
              onChange={(event) => {
                setConfirm(event.target.value);
              }}
            />
            <FieldDescription>
              Use {MIN_PASSWORD_LENGTH} or more characters.
            </FieldDescription>
          </Field>
          {problem === null ? null : (
            <p role="alert" className="text-destructive-foreground text-sm">
              {problem}
            </p>
          )}
          <div>
            <Button type="submit" loading={change.isPending}>
              Change password
            </Button>
          </div>
        </form>
      </CardPanel>
    </Card>
  );
}

/** "Last active 2 hours ago", in the browser's own words for the distance. */
function lastActive(at: Date, now: number): string {
  const minutes = Math.round((now - at.getTime()) / 60_000);
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (minutes < 60) {
    return `Last active ${format.format(-minutes, "minute")}`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return `Last active ${format.format(-hours, "hour")}`;
  }
  return `Last active ${format.format(-Math.round(hours / 24), "day")}`;
}

function SessionsCard() {
  const queryClient = useQueryClient();
  const { session } = Route.useRouteContext();
  const sessions = useQuery(sessionsQuery);
  const currentId = session?.session.id;

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: sessionsQuery.queryKey });

  const revoke = useMutation({
    mutationFn: async (token: string) => {
      const { error } = await auth.revokeSession({ token });
      if (error) {
        throw new Error(error.message ?? "The api refused the sign-out.");
      }
    },
    onSuccess: async () => {
      await refresh();
      notify.success("Session signed out");
    },
    onError: (error) => {
      notify.error("The session was not signed out", {
        description: error.message,
      });
    },
  });

  const revokeOthers = useMutation({
    mutationFn: async () => {
      const { error } = await auth.revokeOtherSessions();
      if (error) {
        throw new Error(error.message ?? "The api refused the sign-out.");
      }
    },
    onSuccess: async () => {
      await refresh();
      notify.success("Signed out of every other session");
    },
    onError: (error) => {
      notify.error("The other sessions were not signed out", {
        description: error.message,
      });
    },
  });

  // This device first, then the most recent use.
  const rows = (sessions.data ?? []).toSorted((left, right) => {
    if (left.id === currentId) {
      return -1;
    }
    if (right.id === currentId) {
      return 1;
    }
    return (
      new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime()
    );
  });
  const others = rows.filter((row) => row.id !== currentId);

  let body;
  if (sessions.isPending) {
    body = (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-5 w-64" />
        <Skeleton className="h-5 w-56" />
      </div>
    );
  } else if (sessions.isError) {
    body = (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="text-muted-foreground text-sm">
          {sessions.error.message}
        </p>
        <Button
          variant="outline"
          onClick={() => {
            void refresh();
          }}
        >
          Try again
        </Button>
      </div>
    );
  } else {
    body = (
      <div className="flex flex-col gap-3">
        <ul className="flex flex-col">
          {rows.map((row) => {
            const device = deviceLabel(row.userAgent);
            const Icon = device.mobile ? SmartphoneIcon : LaptopIcon;
            const mine = row.id === currentId;
            return (
              <li
                key={row.id}
                className="border-border flex min-h-12 items-center gap-3 border-b py-2 last:border-b-0"
              >
                <Icon aria-hidden className="text-muted-foreground size-5" />
                <p className="min-w-0 flex-1 truncate text-sm">
                  {device.label}
                  <span className="text-muted-foreground">
                    {" · "}
                    {mine
                      ? "This device"
                      : lastActive(
                          new Date(row.updatedAt),
                          sessions.dataUpdatedAt
                        )}
                  </span>
                </p>
                {mine ? null : (
                  <Button
                    variant="outline"
                    size="sm"
                    loading={revoke.isPending && revoke.variables === row.token}
                    onClick={() => {
                      revoke.mutate(row.token);
                    }}
                  >
                    Sign out
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        {others.length === 0 ? null : (
          <div>
            <Button
              variant="outline"
              loading={revokeOthers.isPending}
              onClick={() => {
                revokeOthers.mutate();
              }}
            >
              Sign out of all other sessions
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Active sessions</CardTitle>
      </CardHeader>
      <CardPanel className="pt-0">{body}</CardPanel>
    </Card>
  );
}
