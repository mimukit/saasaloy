import { useMutation } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { ExternalLinkIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { AttributeList } from "@repo/ui/blocks/shell/attribute-list";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/ui/components/shell/alert";
import { Button, buttonVariants } from "@repo/ui/components/shell/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@repo/ui/components/shell/card";
import { Field, FieldLabel } from "@repo/ui/components/shell/field";
import { Input } from "@repo/ui/components/shell/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/shell/select";
import { StatusPill } from "@repo/ui/components/shell/status-pill";
import { notify } from "@repo/ui/lib/notify";

import { api } from "@admin/lib/api";

// The Renewal card of the subscription screen, for a plan with `renewal: "payment"`. It shows
// one step at a time: pick a method, pay as the instructions say and send the transaction id,
// then wait for the review. The api decides which step it is; a reload shows the same one.

export type Renewal = NonNullable<
  InferResponseType<typeof api.subscription.subscription.$get, 200>["renewal"]
>;

type Next = NonNullable<NonNullable<Renewal["open"]>["next"]>;
type Instructions = Extract<Next, { kind: "instructions" }>["instructions"];

export function RenewalCard({
  renewal,
  formatAmount,
  onChanged,
}: {
  renewal: Renewal;
  formatAmount: (amount: number, currency: string) => string;
  /** Read the subscription again, after a step the api recorded. */
  onChanged: () => Promise<void>;
}) {
  const { open } = renewal;
  const instructions =
    open?.next?.kind === "instructions" ? open.next.instructions : null;
  const due = new Date(renewal.dueAt).toLocaleDateString();
  const period = renewal.interval === "yearly" ? "year" : "month";

  return (
    <Card>
      <CardHeader>
        <CardTitle>Renewal</CardTitle>
        <CardDescription>
          {renewal.planName} costs{" "}
          {formatAmount(renewal.amount, renewal.currency)} for one {period}. You
          pay for each {period} yourself; nothing is charged automatically.
        </CardDescription>
      </CardHeader>
      <CardPanel className="grid gap-4 pt-0 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span>
            {renewal.overdue ? "Due since" : "Paid until"}{" "}
            <span className="font-medium">{due}</span>
          </span>
          {open?.status === "review" ? (
            <StatusPill label="payment under review" tone="open" />
          ) : null}
          {renewal.locked ? (
            <StatusPill label="plan paused until you pay" tone="warn" />
          ) : null}
        </div>

        {renewal.lastFailed ? (
          <Alert variant="warning">
            <TriangleAlertIcon />
            <AlertTitle>Your last payment was not accepted</AlertTitle>
            <AlertDescription>
              Check the transaction ID and the amount, then renew again. You can
              submit the same transaction ID a second time.
            </AlertDescription>
          </Alert>
        ) : null}

        {open?.status === "review" ? (
          <p className="text-muted-foreground">
            We check your payment of {formatAmount(open.amount, open.currency)}{" "}
            by hand. The new period starts as soon as it is confirmed.
          </p>
        ) : null}

        {open !== null && instructions !== null ? (
          <SubmitForm
            key={open.id}
            renewalId={open.id}
            currency={open.currency}
            amount={open.amount}
            formatAmount={formatAmount}
            instructions={instructions}
            onChanged={onChanged}
          />
        ) : null}

        {open?.next?.kind === "redirect" ? (
          <a
            href={open.next.url}
            className={buttonVariants({ className: "justify-self-start" })}
          >
            <ExternalLinkIcon />
            Continue to payment
          </a>
        ) : null}

        {renewal.canRenew && (open === null || renewal.methods.length > 1) ? (
          <RenewForm
            key={open?.method ?? "new"}
            methods={renewal.methods}
            current={open?.method ?? null}
            onChanged={onChanged}
          />
        ) : null}

        {!renewal.canRenew && open === null ? (
          <p className="text-muted-foreground">
            {renewal.cancels
              ? "This subscription is set to cancel, so it does not renew."
              : `You can renew from ${new Date(renewal.opensAt).toLocaleDateString()}.`}
          </p>
        ) : null}
      </CardPanel>
    </Card>
  );
}

/** Pick a method and start the payment. With one open already, it switches the method. */
function RenewForm({
  methods,
  current,
  onChanged,
}: {
  methods: Renewal["methods"];
  current: string | null;
  onChanged: () => Promise<void>;
}) {
  const items = methods.map(({ id, label }) => ({ label, value: id }));
  const [method, setMethod] = useState<string | null>(
    current ?? items[0]?.value ?? null
  );

  const renew = useMutation({
    mutationFn: async (chosen: string) => {
      const res = await api.subscription.renew.$post({
        json: {
          method: chosen,
          returnUrl: `${window.location.origin}/subscription`,
        },
      });
      const body = await res.json();
      if (res.status !== 200 || !("next" in body)) {
        throw new Error(
          "error" in body ? body.error.message : "The renewal did not start."
        );
      }
      return body.next;
    },
    onSuccess: async (next) => {
      if (next.kind === "redirect") {
        notify.success("Opening the payment page");
        window.location.assign(next.url);
        return;
      }
      if (next.kind === "client") {
        notify.error("This payment method needs its own form", {
          description: "Choose another method, or ask support to help you pay.",
        });
        return;
      }
      await onChanged();
      notify.success(
        next.kind === "settled" ? "Payment recorded" : "Payment started",
        next.kind === "settled"
          ? undefined
          : { description: "Send the money, then enter the transaction ID." }
      );
    },
    onError: async (error) => {
      // A conflict means the page is behind: another tab or a member of staff moved it on.
      await onChanged();
      notify.error("The renewal did not start", {
        description: error.message,
      });
    },
  });

  if (items.length === 0) {
    return (
      <p className="text-muted-foreground">
        No payment method is set up yet. Contact support to renew.
      </p>
    );
  }

  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (method !== null) {
          renew.mutate(method);
        }
      }}
    >
      <Field className="w-full sm:w-56">
        <FieldLabel>
          {current === null ? "Pay with" : "Pay another way"}
        </FieldLabel>
        <Select
          items={items}
          value={method}
          onValueChange={(next: string | null) => {
            setMethod(next);
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Choose a method" />
          </SelectTrigger>
          <SelectPopup>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </Field>
      <Button
        type="submit"
        variant={current === null ? "default" : "outline"}
        disabled={method === null || method === current}
        loading={renew.isPending}
      >
        {current === null ? "Renew" : "Switch method"}
      </Button>
    </form>
  );
}

/** Where to send the money, and the fields the method asks for once it is sent. */
function SubmitForm({
  renewalId,
  currency,
  amount,
  formatAmount,
  instructions,
  onChanged,
}: {
  renewalId: string;
  currency: string;
  amount: number;
  formatAmount: (amount: number, currency: string) => string;
  instructions: Instructions;
  onChanged: () => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const { account, fields, note } = instructions;
  const digits = digitsOf(currency);

  const submit = useMutation({
    mutationFn: async () => {
      const claimed = values.amount?.trim();
      const res = await api.subscription.renew.submit.$post({
        json: {
          renewalId,
          senderAccount: values.senderAccount,
          transactionId: values.transactionId,
          // The api counts in minor units; the payer types what their receipt shows.
          ...(claimed
            ? { amount: Math.round(Number(claimed) * 10 ** digits) }
            : {}),
        },
      });
      const body = await res.json();
      if (res.status !== 200) {
        throw new Error(
          "error" in body ? body.error.message : "The payment was not sent."
        );
      }
    },
    onSuccess: async () => {
      await onChanged();
      notify.success("Payment sent for review");
    },
    onError: (error) => {
      notify.error("The payment was not sent", { description: error.message });
    },
  });

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit.mutate();
      }}
    >
      <AttributeList
        items={[
          { label: "Amount", value: formatAmount(amount, currency) },
          ...(account === undefined
            ? []
            : [
                { label: "Send to", value: account.label },
                {
                  label: "Account",
                  value: <span className="font-mono">{account.number}</span>,
                },
                ...(account.name === undefined
                  ? []
                  : [{ label: "Name", value: account.name }]),
              ]),
        ]}
      />
      {note === undefined ? null : (
        <p className="text-muted-foreground">{note}</p>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        {fields.map((field) => (
          <Field key={field.id}>
            <FieldLabel>{field.label}</FieldLabel>
            <Input
              placeholder={
                field.placeholder ??
                (field.id === "amount"
                  ? (amount / 10 ** digits).toFixed(digits)
                  : "Such as 8N7A6D5E4F")
              }
              required
              inputMode={field.id === "amount" ? "decimal" : undefined}
              value={values[field.id] ?? ""}
              onChange={(event) => {
                const { value } = event.target;
                setValues((previous) => ({ ...previous, [field.id]: value }));
              }}
            />
          </Field>
        ))}
      </div>
      <Button
        type="submit"
        className="justify-self-start"
        loading={submit.isPending}
      >
        Send for review
      </Button>
    </form>
  );
}

/** How many decimals the currency has: 2 for BDT, 0 for JPY. */
function digitsOf(currency: string): number {
  return (
    new Intl.NumberFormat(undefined, {
      currency,
      style: "currency",
    }).resolvedOptions().maximumFractionDigits ?? 2
  );
}
