import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { CopyIcon, KeyRoundIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { API_KEY_SCOPES } from "@repo/auth/api-key-scopes";
import { EmptyState } from "@repo/ui/blocks/shell/empty-state";
import { PageHeader } from "@repo/ui/blocks/shell/page-header";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@repo/ui/components/shell/alert-dialog";
import { Button } from "@repo/ui/components/shell/button";
import { Checkbox } from "@repo/ui/components/shell/checkbox";
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@repo/ui/components/shell/dialog";
import { Field, FieldLabel } from "@repo/ui/components/shell/field";
import { Input } from "@repo/ui/components/shell/input";
import { Label } from "@repo/ui/components/shell/label";
import { Skeleton } from "@repo/ui/components/shell/skeleton";
import { copyText } from "@repo/ui/lib/clipboard";
import { notify } from "@repo/ui/lib/notify";
import { PageBody } from "@repo/ui/containers/shell/page-body";

import { auth } from "@app/lib/auth";

// The API keys settings page: the signed-in person's own keys, a create form and a revoke.
//
// Every call goes through the auth client's `apiKey.*` endpoints on `/auth`, which answer
// for the session user only, so the page can never list or revoke another user's key.
//
// The `agent` module's Agents page caches the same keys in another shape, so each page has
// its own key under the `["api-keys"]` prefix. A create or revoke invalidates the prefix,
// so the other page refetches on its next mount.
//
// The scope travels as `metadata.scope`: the plugin refuses `permissions` from a browser,
// and `apiKeyScopeGuard()` checks the scope against `API_KEY_SCOPES` before the row is
// written. A key with no scope issues and holds nothing.

export const Route = createFileRoute("/api-keys")({ component: ApiKeys });

const KEYS_QUERY = queryOptions({
  queryKey: ["api-keys", "settings"],
  queryFn: async () => {
    const result = await auth.apiKey.list();
    if (result.error) {
      throw new Error(result.error.message);
    }
    // The list endpoint answers `{ apiKeys, total }`, not a bare array.
    return result.data?.apiKeys ?? [];
  },
});

/** Every resource-and-action pair the project lets a key carry, as "resource:action". */
const PAIRS = Object.entries(API_KEY_SCOPES).flatMap(([resource, actions]) =>
  actions.map((action) => `${resource}:${action}`)
);

/** The checked pairs as the `{ resource: [action] }` scope the guard reads. */
function scopeOf(pairs: readonly string[]): Record<string, string[]> {
  const scope: Record<string, string[]> = {};
  for (const pair of pairs) {
    const [resource = "", action = ""] = pair.split(":");
    (scope[resource] ??= []).push(action);
  }
  return scope;
}

function ApiKeys() {
  const queryClient = useQueryClient();
  const keys = useQuery(KEYS_QUERY);
  const [createOpen, setCreateOpen] = useState(false);
  const [issued, setIssued] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<{ id: string; name: string } | null>(
    null
  );

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["api-keys"] });

  const revoke = useMutation({
    mutationFn: async (keyId: string) => {
      const result = await auth.apiKey.delete({ keyId });
      if (result.error) {
        throw new Error(result.error.message);
      }
    },
    onSuccess: async () => {
      setRevoking(null);
      notify.success("Key revoked");
      await refresh();
    },
    onError: (error) => {
      setRevoking(null);
      notify.error("The key was not revoked", { description: error.message });
    },
  });

  let body;
  if (keys.isPending) {
    body = (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-5 w-64" />
        <Skeleton className="h-5 w-56" />
      </div>
    );
  } else if (keys.isError) {
    body = (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="text-muted-foreground text-sm">{keys.error.message}</p>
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
  } else if (keys.data.length === 0) {
    body = (
      <EmptyState
        icon={KeyRoundIcon}
        title="No API keys yet"
        description="A key lets a script or an agent call the api as you."
      />
    );
  } else {
    body = (
      <ul className="border-border flex max-w-3xl flex-col rounded-lg border">
        {keys.data.map((key) => (
          <li
            key={key.id}
            className="border-border flex items-center gap-3 border-b px-4 py-3 last:border-b-0"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">
                {key.name ?? "Unnamed key"}
              </p>
              <p className="text-muted-foreground text-xs">
                {key.start === null || key.start === undefined
                  ? null
                  : `${key.start}… · `}
                Created {new Date(key.createdAt).toLocaleDateString()}
              </p>
            </div>
            <Button
              variant="destructive-outline"
              size="sm"
              onClick={() => {
                setRevoking({ id: key.id, name: key.name ?? "this key" });
              }}
            >
              Revoke
            </Button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <>
      <PageHeader
        title="API keys"
        description="Keys that call the api as you."
        actions={
          <Button
            onClick={() => {
              setCreateOpen(true);
            }}
          >
            <PlusIcon />
            New key
          </Button>
        }
      />
      <PageBody>
        {issued === null ? null : (
          <IssuedBanner
            secret={issued}
            onDismiss={() => {
              setIssued(null);
            }}
          />
        )}
        {body}
      </PageBody>
      <CreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onIssued={async (secret) => {
          setIssued(secret);
          setCreateOpen(false);
          await refresh();
        }}
      />
      <AlertDialog
        open={revoking !== null}
        onOpenChange={(next) => {
          if (!next) {
            setRevoking(null);
          }
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke {revoking?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The api refuses this key from now on. A script that uses it stops
              working.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              Cancel
            </AlertDialogClose>
            <Button
              variant="destructive"
              loading={revoke.isPending}
              onClick={() => {
                if (revoking !== null) {
                  revoke.mutate(revoking.id);
                }
              }}
            >
              Revoke key
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

/** The new key, shown once: the api stores only its hash. */
function IssuedBanner({
  secret,
  onDismiss,
}: {
  secret: string;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      className="border-border bg-muted/40 flex max-w-3xl flex-col gap-2 rounded-lg border p-4"
    >
      <p className="text-sm font-medium">
        Copy your new key now. It is shown once.
      </p>
      <div className="flex items-center gap-2">
        <code className="bg-background min-w-0 flex-1 truncate rounded-md border px-2 py-1 font-mono text-xs">
          {secret}
        </code>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            copyText(secret)
              .then(() => {
                notify.success("Key copied");
              })
              .catch(() => {
                notify.error("Copy failed", {
                  description: "Select the text and copy it by hand.",
                });
              });
          }}
        >
          <CopyIcon />
          Copy
        </Button>
        <Button variant="ghost" size="sm" onClick={onDismiss}>
          Done
        </Button>
      </div>
    </div>
  );
}

function CreateDialog({
  open,
  onOpenChange,
  onIssued,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onIssued: (secret: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [pairs, setPairs] = useState<readonly string[]>([]);

  const create = useMutation({
    mutationFn: async () => {
      const scope = scopeOf(pairs);
      const result = await auth.apiKey.create({
        name: name.trim(),
        ...(Object.keys(scope).length > 0 ? { metadata: { scope } } : {}),
      });
      if (result.error) {
        throw new Error(result.error.message);
      }
      return result.data?.key ?? "";
    },
    onSuccess: async (secret) => {
      setName("");
      setPairs([]);
      await onIssued(secret);
    },
    onError: (error) => {
      notify.error("The key was not issued", { description: error.message });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>New API key</DialogTitle>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-4">
            <Field>
              <FieldLabel>Name</FieldLabel>
              <Input
                placeholder="Such as deploy pipeline"
                required
                maxLength={64}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                }}
              />
            </Field>
            {PAIRS.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                This project declares no scopes yet, so the key holds none.
              </p>
            ) : (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-medium">Scope</legend>
                {PAIRS.map((pair) => (
                  <Label key={pair} className="gap-2 font-normal">
                    <Checkbox
                      checked={pairs.includes(pair)}
                      onCheckedChange={(checked) => {
                        setPairs((current) =>
                          checked
                            ? [...current, pair]
                            : current.filter((other) => other !== pair)
                        );
                      }}
                    />
                    <code className="font-mono text-xs">{pair}</code>
                  </Label>
                ))}
              </fieldset>
            )}
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" />}>
              Cancel
            </DialogClose>
            <Button type="submit" loading={create.isPending}>
              Create key
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
