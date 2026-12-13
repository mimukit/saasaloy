import { useMutation } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { PageHeader } from "@repo/ui/blocks/shell/page-header";
import { Avatar, AvatarFallback } from "@repo/ui/components/shell/avatar";
import { Button } from "@repo/ui/components/shell/button";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "@repo/ui/components/shell/field";
import { Input } from "@repo/ui/components/shell/input";
import { toastManager } from "@repo/ui/components/shell/toast";
import { PageBody } from "@repo/ui/containers/shell/page-body";
import { initialsOf } from "@repo/ui/lib/shell/initials";

import { auth, forgetSession } from "@app/lib/auth";
import { contactOf } from "@app/lib/contact";

// The Profile settings page: the account's name, which the person may change through
// Better Auth's `updateUser`, and the sign-in contact, which they may not. A change of
// email needs a verified address on both ends, so the page sends them to support rather
// than offer a field the server would refuse.
//
// The avatar is the initials the sidebar shows. There is no upload: a stored picture
// needs a storage module the app does not depend on.
export const Route = createFileRoute("/profile")({ component: Profile });

function Profile() {
  const router = useRouter();
  const { session } = Route.useRouteContext();
  const contact = session ? contactOf(session.user.email) : "";
  const saved = session?.user.name ?? "";
  const [name, setName] = useState(saved);

  const save = useMutation({
    mutationFn: async (next: string) => {
      const { error } = await auth.updateUser({ name: next });
      if (error) {
        throw new Error(error.message ?? "The api refused the change.");
      }
    },
    onSuccess: async () => {
      // The sidebar and the header read the cached session, so drop it and load it again.
      forgetSession();
      await router.invalidate();
      toastManager.add({ type: "success", title: "Profile saved" });
    },
    onError: (error) => {
      toastManager.add({
        type: "error",
        title: "Your profile was not saved",
        description: error.message,
      });
    },
  });

  const trimmed = name.trim();

  return (
    <>
      <PageHeader title="Profile" />
      <PageBody>
        <form
          className="flex max-w-md flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (trimmed === "") {
              toastManager.add({ type: "error", title: "Enter a name" });
              return;
            }
            save.mutate(trimmed);
          }}
        >
          <Field>
            <FieldLabel>Name</FieldLabel>
            <Input
              value={name}
              autoComplete="name"
              required
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </Field>
          <Field>
            <FieldLabel>Email</FieldLabel>
            <Input value={contact} readOnly />
            <FieldDescription>
              Contact support to change your email.
            </FieldDescription>
          </Field>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Avatar</span>
            <Avatar className="size-12 rounded-md">
              <AvatarFallback className="rounded-md">
                {initialsOf(trimmed || contact)}
              </AvatarFallback>
            </Avatar>
          </div>
          <div>
            <Button type="submit" loading={save.isPending}>
              Save changes
            </Button>
          </div>
        </form>
      </PageBody>
    </>
  );
}
