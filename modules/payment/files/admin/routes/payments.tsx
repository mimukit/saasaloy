import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import type { ErrorComponentProps } from "@tanstack/react-router";
import {
  BanknoteIcon,
  HistoryIcon,
  ReceiptTextIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { z } from "zod";

import { DataTable } from "@repo/ui/blocks/shell/data-table";
import type { DataTableColumn } from "@repo/ui/blocks/shell/data-table";
import { DetailPanel } from "@repo/ui/blocks/shell/detail-panel";
import { FilterChips } from "@repo/ui/blocks/shell/filter-chips";
import { PageHeader } from "@repo/ui/blocks/shell/page-header";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/ui/components/shell/alert";
import { Button } from "@repo/ui/components/shell/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@repo/ui/components/shell/dialog";
import { Field, FieldLabel } from "@repo/ui/components/shell/field";
import { Input } from "@repo/ui/components/shell/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/shell/select";
import { Checkbox } from "@repo/ui/components/shell/checkbox";
import { StatusPill } from "@repo/ui/components/shell/status-pill";
import type { StatusTone } from "@repo/ui/components/shell/status-pill";
import { Textarea } from "@repo/ui/components/shell/textarea";
import { notify } from "@repo/ui/lib/notify";
import { PageLayout } from "@repo/ui/containers/shell/page-layout";

import { paymentsSearchExtension } from "@admin/extend/payments";
import { api } from "@admin/lib/api";
import { contactOf } from "@admin/lib/contact";

// The Payments screen at `/payments`, shipped by `modules/payment`. The router plugin wires
// it from the path, and the module's `admin.nav` row adds the "Payments" row under Manage.
//
// It lists one-time payments from every installed provider, and it is the review queue for
// the providers that cannot check a payment themselves. A `submitted` payment is a claim: a
// shopper says they sent money and typed a transaction ID. Nothing on this screen verifies
// that claim. The staff member finds the ID in the receiving account's own statement, then
// confirms or rejects here, and the api records who decided. A `pending` payment whose
// method takes no submission (cash on delivery) is reviewed from `pending`: confirm it when
// the courier remits the cash, or reject it with a delivery reason.
//
// On the Pending chip, each cash-on-delivery payment that waits for its decision has a
// checkbox. Staff tick the ones the courier paid in and confirm them together from the bar
// under the list; each still goes through the review route one by one, so each writes its
// own event and audit row. The Method select narrows the list to one method.
//
// Every call goes to `apps/api`'s `/admin/payment` routes behind `requireAdmin`, and this
// file names no provider. Adding `payment-manual` or a gateway later changes the rows, not
// this file.
//
// The record's status sits in the detail panel's header. A `submitted` payment shows the
// "Nothing here is verified" warning as the panel's banner and pins Confirm and Reject in
// its footer, so neither scrolls away under a long history. Below `md` the table becomes
// a card list and the panel a sheet, both drawn by the shared admin parts.

const STATUS_FILTERS = [
  { id: "submitted", label: "Submitted" },
  { id: "successful", label: "Successful" },
  { id: "failed", label: "Failed" },
  { id: "pending", label: "Pending" },
  { id: "cancelled", label: "Cancelled" },
] as const;

type StatusFilter = (typeof STATUS_FILTERS)[number]["id"];

const STATUS_LABEL: Record<StatusFilter, string> = {
  cancelled: "Cancelled",
  failed: "Failed",
  pending: "Pending",
  submitted: "Submitted",
  successful: "Successful",
};

const REJECT_REASONS = [
  { id: "amount_mismatch", label: "Amount does not match", for: "submission" },
  { id: "not_found", label: "Transaction not found", for: "submission" },
  { id: "duplicate", label: "Duplicate submission", for: "submission" },
  { id: "delivery_refused", label: "Buyer refused delivery", for: "delivery" },
  { id: "delivery_failed", label: "Delivery failed", for: "delivery" },
  { id: "other", label: "Other", for: "both" },
] as const;

type RejectReason = (typeof REJECT_REASONS)[number]["id"];

/**
 * The reasons that fit `payment`, as Select items, so the trigger shows the label and not
 * the id. A payment nobody submits (cash on delivery) fails at the door, so it takes the
 * delivery reasons; a submitted claim takes the submission ones.
 */
function rejectItems(payment: Payment) {
  const kind = payment.takesNoSubmission ? "delivery" : "submission";
  return REJECT_REASONS.filter(
    (item) => item.for === kind || item.for === "both"
  ).map((item) => ({ label: item.label, value: item.id }));
}

const LIST_KEY = ["admin", "payment", "payments"] as const;

const paymentsQuery = (status: StatusFilter) =>
  queryOptions({
    queryKey: [...LIST_KEY, "list", status],
    queryFn: async () => {
      const res = await api.admin.payment.payments.$get({ query: { status } });
      // `res.status === 200`, not `res.ok`: `hc` keys the body type by status code, and
      // the narrow is what drops the error envelope out of the union.
      if (res.status !== 200) {
        throw new Error(`The api answered ${String(res.status)}.`);
      }
      return res.json();
    },
  });

const paymentQuery = (id: string) =>
  queryOptions({
    queryKey: [...LIST_KEY, "detail", id],
    queryFn: async () => {
      const res = await api.admin.payment.payments[":id"].$get({
        param: { id },
      });
      // Read before the narrowing: a 404 is an answer, a link to an id the api does not
      // know, and the panel says so.
      const status: number = res.status;
      if (status === 404) {
        return null;
      }
      if (res.status !== 200) {
        throw new Error(`The api answered ${String(res.status)}.`);
      }
      return res.json();
    },
  });

// The screen's search params. `?payment=<id>` opens that payment's panel, so another screen
// can link to one payment; a malformed value is dropped. The project's own keys come
// from src/extend/payments.ts, a seed file the project owns, spread in here so a key
// added there is typed on `Route.useSearch()` and on every link to `/payments` with no
// edit to this file. A key of this file's own goes before the spread, so a project key
// of the same name wins.
const paymentsSearch = z.object({
  payment: z
    .string()
    .regex(/^[\w-]{1,64}$/u)
    .optional()
    .catch(undefined),
  ...paymentsSearchExtension,
});

export const Route = createFileRoute("/payments")({
  validateSearch: paymentsSearch,
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(paymentsQuery("submitted")),
  component: Payments,
  errorComponent: PaymentsError,
});

/**
 * One row and one detail, taken from the queries' own return types rather than
 * redeclared, so a field the api drops lands as a typecheck failure in this file.
 */
type Payment = Awaited<
  ReturnType<NonNullable<ReturnType<typeof paymentsQuery>["queryFn"]>>
>["payments"][number];

type PaymentDetail = NonNullable<
  Awaited<ReturnType<NonNullable<ReturnType<typeof paymentQuery>["queryFn"]>>>
>;

type PaymentEvent = PaymentDetail["events"][number];

/** A 409 from a review: another staff member decided first. Shown as a toast, not inline. */
class ReviewConflictError extends Error {
  override name = "ReviewConflictError";
}

/** The api's error envelope, read off any non-200 body, or a fallback sentence. */
function errorMessage(body: unknown, fallback: string): string {
  if (
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof body.error === "object" &&
    body.error !== null &&
    "message" in body.error &&
    typeof body.error.message === "string"
  ) {
    return body.error.message;
  }
  return fallback;
}

// The api stores every amount in the currency's minor unit. The exponent comes from the
// currency, not a hard 100: JPY has no minor unit, and dividing by 100 would show ¥9900
// as ¥99.
function currencyFormat(currency: string) {
  return new Intl.NumberFormat(undefined, {
    currency: currency.toUpperCase(),
    style: "currency",
  });
}

function minorDigits(currency: string): number {
  return currencyFormat(currency).resolvedOptions().maximumFractionDigits ?? 2;
}

function money(amount: number, currency: string): string {
  return currencyFormat(currency).format(amount / 10 ** minorDigits(currency));
}

const RELATIVE = new Intl.RelativeTimeFormat(undefined, {
  numeric: "auto",
  style: "short",
});

/** "5 min ago", "1 hr ago", "yesterday": the table's time columns. */
function ago(iso: string | null): string | null {
  if (iso === null) {
    return null;
  }
  const seconds = (new Date(iso).getTime() - Date.now()) / 1000;
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ["second", 60],
    ["minute", 60],
    ["hour", 24],
    ["day", 30],
    ["month", 12],
  ];
  let value = seconds;
  for (const [unit, size] of steps) {
    if (Math.abs(value) < size) {
      return RELATIVE.format(Math.round(value), unit);
    }
    value /= size;
  }
  return RELATIVE.format(Math.round(value), "year");
}

function dateTime(iso: string | null): string | null {
  return iso === null
    ? null
    : new Date(iso).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

function time(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { timeStyle: "short" });
}

function reference(payment: Payment): string {
  return `${payment.referenceType} · ${payment.referenceId}`;
}

/** `bkash_personal` reads "Bkash personal". A provider owns the method id, not this page. */
function methodLabel(method: string): string {
  const words = method.replaceAll(/[_-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function amountDiffers(payment: Payment): boolean {
  return (
    payment.claimedAmount !== null && payment.claimedAmount !== payment.amount
  );
}

/** What a refund may still return: the settled figure, less what went back already. */
function refundable(payment: Payment): number {
  return (payment.settledAmount ?? payment.amount) - payment.refundedAmount;
}

// `submitted` is the live state on this screen, the one that waits for a person, so it
// takes the blue `open` pill. A settled payment is `ok`, a failed one `bad`, and the two
// states nobody acts on here stay `neutral`.
const STATUS_TONE: Record<StatusFilter, StatusTone> = {
  cancelled: "neutral",
  failed: "bad",
  pending: "neutral",
  submitted: "open",
  successful: "ok",
};

function statusPill(status: StatusFilter) {
  return <StatusPill label={STATUS_LABEL[status]} tone={STATUS_TONE[status]} />;
}

/** The claim and the checkout disagree: a staff member checks the statement for which. */
function amountDiffersPill() {
  return (
    <StatusPill
      label="Amount differs"
      icon={<TriangleAlertIcon />}
      tone="warn"
    />
  );
}

function StatusCell({ payment }: { payment: Payment }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {statusPill(payment.status)}
      {amountDiffers(payment) ? amountDiffersPill() : null}
      {payment.refundedAmount > 0 ? (
        <StatusPill
          label={`Refunded ${money(payment.refundedAmount, payment.currency)}`}
          tone="neutral"
        />
      ) : null}
    </span>
  );
}

const referenceColumn: DataTableColumn<Payment> = {
  id: "reference",
  header: "Reference",
  card: "title",
  value: reference,
  sortable: true,
  cell: (payment) => (
    <span className="truncate font-medium">{reference(payment)}</span>
  ),
};

const methodColumn: DataTableColumn<Payment> = {
  id: "method",
  header: "Method",
  card: "line",
  value: (payment) => methodLabel(payment.method),
  sortable: true,
};

const amountColumn: DataTableColumn<Payment> = {
  id: "amount",
  header: "Amount",
  card: "trailing",
  value: (payment) => payment.amount,
  sortable: true,
  align: "end",
  cell: (payment) => (
    <span className="tabular-nums">
      {money(payment.amount, payment.currency)}
    </span>
  ),
};

const transactionColumn: DataTableColumn<Payment> = {
  id: "transaction",
  header: "Transaction ID",
  card: "line",
  value: (payment) => payment.transactionId,
  cell: (payment) =>
    payment.transactionId === null ? null : (
      // A gateway's own ids run long. Truncate in the table; the panel shows it whole.
      <span
        title={payment.transactionId}
        className="block max-w-40 truncate font-mono text-xs"
      >
        {payment.transactionId}
      </span>
    ),
};

const statusColumn: DataTableColumn<Payment> = {
  id: "status",
  header: "Status",
  card: "line",
  value: (payment) => payment.status,
  cell: (payment) => <StatusCell payment={payment} />,
};

/** The queue view: what the shopper submitted, oldest first as the api sends it. */
const QUEUE_COLUMNS: readonly DataTableColumn<Payment>[] = [
  referenceColumn,
  methodColumn,
  amountColumn,
  transactionColumn,
  {
    id: "submitted",
    header: "Submitted",
    card: "line",
    value: (payment) =>
      payment.submittedAt === null ? null : new Date(payment.submittedAt),
    sortable: true,
    cell: (payment) => (
      <span className="text-muted-foreground">{ago(payment.submittedAt)}</span>
    ),
  },
  statusColumn,
];

/** The Successful view adds who took the money and when it settled. */
const SETTLED_COLUMNS: readonly DataTableColumn<Payment>[] = [
  referenceColumn,
  methodColumn,
  amountColumn,
  transactionColumn,
  {
    id: "provider",
    header: "Provider",
    card: "line",
    value: (payment) => payment.provider,
    sortable: true,
  },
  {
    id: "settled",
    header: "Settled",
    card: "line",
    value: (payment) =>
      payment.settledAt === null ? null : new Date(payment.settledAt),
    sortable: true,
    cell: (payment) => (
      <span className="text-muted-foreground">{ago(payment.settledAt)}</span>
    ),
  },
  statusColumn,
];

/** One line of the history, in words a staff member reads without the status machine. */
function describeEvent(event: PaymentEvent, provider: string): string {
  const by =
    event.actorEmail === null ? "" : ` by ${contactOf(event.actorEmail)}`;
  if (event.fromStatus === null) {
    return `Created, ${event.toStatus}`;
  }
  switch (event.toStatus) {
    case "submitted": {
      return "Submitted by the shopper";
    }
    case "successful": {
      return event.actorEmail === null
        ? `Paid through ${provider}`
        : `Confirmed${by}`;
    }
    case "failed": {
      const reason = REJECT_REASONS.find((item) => item.id === event.reason);
      // A staff rejection always carries a reason; a gateway's decline never does.
      return reason === undefined
        ? `Failed${by}`
        : `Rejected${by}: ${reason.label}`;
    }
    case "cancelled": {
      return `Cancelled${by}`;
    }
    default: {
      return `Moved to ${event.toStatus}${by}`;
    }
  }
}

interface HistoryLine {
  id: string;
  at: string;
  text: string;
  note: string | null;
}

/** Status events and refunds as one timeline, newest first. */
function historyOf(detail: PaymentDetail): HistoryLine[] {
  const { payment } = detail;
  const lines: HistoryLine[] = [
    ...detail.events.map((event) => ({
      at: event.createdAt,
      id: event.id,
      note: event.note,
      text: describeEvent(event, payment.provider),
    })),
    ...detail.refunds.map((refund) => ({
      at: refund.createdAt,
      id: refund.id,
      note: refund.note,
      text: `Refund recorded, ${money(refund.amount, payment.currency)}`,
    })),
  ];
  return lines.toSorted((left, right) => right.at.localeCompare(left.at));
}

function History({ lines }: { lines: readonly HistoryLine[] }) {
  if (lines.length === 0) {
    return <p className="text-muted-foreground px-1 py-1 text-sm">Loading…</p>;
  }
  return (
    <ol className="flex flex-col gap-2 px-1 py-1 text-sm">
      {lines.map((line) => (
        <li key={line.id} className="flex gap-2.5">
          <span
            aria-hidden="true"
            className="bg-border mt-1.5 size-2 shrink-0 rounded-full"
          />
          <div className="min-w-0">
            <p>{line.text}</p>
            {line.note === null || line.note === "" ? null : (
              <p className="text-muted-foreground break-words">{line.note}</p>
            )}
            <p className="text-muted-foreground text-xs">{time(line.at)}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

// The two dialogs render inside the detail node, not beside the table. Below `md` that
// node sits in PageLayout's sheet, and a dialog nested under the sheet's popup is the
// topmost layer: Escape and an outside press close the dialog alone, not the sheet too.
//
// Each form keeps its fields in a child of the popup. The popup unmounts when the dialog
// closes, by Cancel, by Escape or after a successful submit, so the next open starts
// empty with no reset to remember.

function RejectDialog({
  payment,
  open,
  pending,
  error,
  onCancel,
  onReject,
}: {
  payment: Payment;
  open: boolean;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onReject: (reason: RejectReason, note: string) => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onCancel();
        }
      }}
    >
      <DialogPopup>
        <RejectForm
          payment={payment}
          pending={pending}
          error={error}
          onReject={onReject}
        />
      </DialogPopup>
    </Dialog>
  );
}

function RejectForm({
  payment,
  pending,
  error,
  onReject,
}: {
  payment: Payment;
  pending: boolean;
  error: string | null;
  onReject: (reason: RejectReason, note: string) => void;
}) {
  const [reason, setReason] = useState<RejectReason | null>(null);
  const [note, setNote] = useState("");
  const items = rejectItems(payment);

  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (reason !== null) {
          onReject(reason, note);
        }
      }}
    >
      <DialogHeader>
        <DialogTitle>Reject this payment?</DialogTitle>
        <DialogDescription>
          {reference(payment)} · {methodLabel(payment.method)} ·{" "}
          {money(payment.amount, payment.currency)} asked
          {payment.claimedAmount === null
            ? ""
            : `, ${money(payment.claimedAmount, payment.currency)} claimed`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel className="grid gap-4">
        <Field>
          <FieldLabel>Reason</FieldLabel>
          <Select
            items={items}
            value={reason}
            required
            onValueChange={(next: RejectReason | null) => {
              setReason(next);
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Choose a reason" />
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
        <Field>
          <FieldLabel>Note for the shopper (optional)</FieldLabel>
          <Textarea
            placeholder="Visible to the shopper"
            value={note}
            maxLength={1000}
            onChange={(event) => {
              setNote(event.target.value);
            }}
          />
        </Field>
        <p className="text-muted-foreground text-sm">
          {payment.takesNoSubmission
            ? "The payment closes as failed. The order that owns it decides what happens next."
            : "The shopper can submit the same transaction ID again after a rejection."}
        </p>
        {error === null ? null : (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        )}
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose>
        <Button
          type="submit"
          variant="destructive"
          disabled={pending || reason === null}
        >
          {pending ? "Rejecting…" : "Reject payment"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function RefundDialog({
  payment,
  open,
  pending,
  error,
  onCancel,
  onRefund,
}: {
  payment: Payment;
  open: boolean;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onRefund: (amount: number, note: string) => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onCancel();
        }
      }}
    >
      <DialogPopup>
        <RefundForm
          payment={payment}
          pending={pending}
          error={error}
          onRefund={onRefund}
        />
      </DialogPopup>
    </Dialog>
  );
}

function RefundForm({
  payment,
  pending,
  error,
  onRefund,
}: {
  payment: Payment;
  pending: boolean;
  error: string | null;
  onRefund: (amount: number, note: string) => void;
}) {
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");

  const digits = minorDigits(payment.currency);
  const remaining = refundable(payment);
  const parsed = Number(amount);
  const minor = Math.round(parsed * 10 ** digits);
  const valid =
    amount.trim() !== "" &&
    Number.isFinite(parsed) &&
    minor > 0 &&
    minor <= remaining;

  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) {
          onRefund(minor, note);
        }
      }}
    >
      <DialogHeader>
        <DialogTitle>Record a refund</DialogTitle>
        <DialogDescription>
          Log a refund you already sent. Up to{" "}
          {money(remaining, payment.currency)} of{" "}
          {money(payment.settledAmount ?? payment.amount, payment.currency)} is
          left to refund.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel className="grid gap-4">
        <Field>
          <FieldLabel>Amount ({payment.currency.toUpperCase()})</FieldLabel>
          <Input
            placeholder={(0).toFixed(digits)}
            type="number"
            inputMode="decimal"
            required
            min={1 / 10 ** digits}
            max={remaining / 10 ** digits}
            step={1 / 10 ** digits}
            value={amount}
            aria-invalid={amount !== "" && !valid ? true : undefined}
            onChange={(event) => {
              setAmount(event.target.value);
            }}
          />
        </Field>
        <Field>
          <FieldLabel>Note (optional)</FieldLabel>
          <Textarea
            placeholder="Such as refunded by bank transfer"
            value={note}
            maxLength={1000}
            onChange={(event) => {
              setNote(event.target.value);
            }}
          />
        </Field>
        {error === null ? null : (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        )}
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose>
        <Button type="submit" disabled={pending || !valid}>
          {pending ? "Recording…" : "Record refund"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The panel for a `?payment=<id>` link that opens no payment. */
function UnopenedPaymentPanel({
  id,
  error,
  onClose,
  onRetry,
}: {
  id: string;
  /** Why the read failed, or `null` when the api knows no payment with this id. */
  error: string | null;
  onClose: () => void;
  onRetry: () => void;
}) {
  return (
    <DetailPanel
      title={error === null ? "Payment not found" : "Payment did not load"}
      onClose={onClose}
      className="flex-1"
      banner={
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertDescription>
            {error === null
              ? "No payment has this ID. Check the link you followed."
              : error}
          </AlertDescription>
        </Alert>
      }
      attributes={[
        {
          label: "Payment ID",
          value: <span className="font-mono text-xs break-all">{id}</span>,
        },
      ]}
      footer={
        error === null ? undefined : (
          <Button variant="outline" onClick={onRetry}>
            Try again
          </Button>
        )
      }
    />
  );
}

/** The panel beside the table, built from the detail query and the list row before it. */
function PaymentDetailView({
  payment,
  detail,
  pending,
  error,
  onClose,
  onConfirm,
  onReject,
  onRefund,
}: {
  payment: Payment;
  detail: PaymentDetail | undefined;
  pending: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
  onReject: () => void;
  onRefund: () => void;
}) {
  const history = detail === undefined ? [] : historyOf(detail);
  const confirmedBy = detail?.events.findLast(
    (event) => event.toStatus === "successful"
  )?.actorEmail;
  const account = payment.receivingAccount;
  const paidTo =
    account === null ? null : `${account.label} · ${account.number}`;

  const submission = {
    id: "submission",
    label: "Submission",
    icon: ReceiptTextIcon,
    items: [
      {
        label: "Transaction ID",
        value:
          payment.transactionId === null ? null : (
            <span className="font-mono text-xs">{payment.transactionId}</span>
          ),
      },
      {
        label: "Sender",
        value:
          payment.senderAccount === null ? null : (
            <span className="font-mono text-xs">{payment.senderAccount}</span>
          ),
      },
      { label: "Paid to", value: paidTo },
      { label: "Submitted", value: dateTime(payment.submittedAt) },
    ],
  };

  const paymentGroup = {
    id: "payment",
    label: "Payment",
    icon: BanknoteIcon,
    items: [
      { label: "Provider", value: payment.provider },
      { label: "Reference", value: reference(payment) },
      {
        label: "User",
        value: payment.userEmail === null ? null : contactOf(payment.userEmail),
      },
      {
        label: "Payment ID",
        value: (
          <span className="text-muted-foreground font-mono text-xs">
            {payment.id}
          </span>
        ),
      },
    ],
  };

  const historyGroup = {
    id: "history",
    label: "History",
    icon: HistoryIcon,
    items: [{ label: "Events", value: <History lines={history} /> }],
  };

  const isSubmitted = payment.status === "submitted";
  const isSuccessful = payment.status === "successful";

  const attributes = isSubmitted
    ? [
        {
          label: "Asked at checkout",
          value: (
            <span className="font-semibold tabular-nums">
              {money(payment.amount, payment.currency)}
            </span>
          ),
        },
        {
          label: "Claimed",
          value:
            payment.claimedAmount === null ? null : (
              // The "Amount differs" pill sits in the header; here the claim takes its colour.
              <span
                className={
                  amountDiffers(payment)
                    ? "text-status-warn-foreground font-semibold tabular-nums"
                    : "font-semibold tabular-nums"
                }
              >
                {money(payment.claimedAmount, payment.currency)}
              </span>
            ),
        },
      ]
    : [
        { label: "Amount", value: money(payment.amount, payment.currency) },
        // Only a successful payment can carry a refund, so the row is noise elsewhere.
        ...(isSuccessful
          ? [
              {
                label: "Refunded",
                value:
                  payment.refundedAmount > 0 ? (
                    money(payment.refundedAmount, payment.currency)
                  ) : (
                    <span className="text-muted-foreground">none</span>
                  ),
              },
            ]
          : []),
        {
          label: "Transaction ID",
          value:
            payment.transactionId === null ? null : (
              <span className="font-mono text-xs">{payment.transactionId}</span>
            ),
        },
        ...(isSuccessful
          ? [
              {
                label: "Confirmed by",
                value: confirmedBy ? contactOf(confirmedBy) : null,
              },
            ]
          : []),
      ];

  return (
    <DetailPanel
      title={reference(payment)}
      onClose={onClose}
      className="flex-1"
      status={
        <>
          {statusPill(payment.status)}
          {amountDiffers(payment) ? amountDiffersPill() : null}
        </>
      }
      banner={
        isSubmitted ? (
          <Alert variant="warning">
            <TriangleAlertIcon />
            <AlertTitle>Nothing here is verified.</AlertTitle>
            <AlertDescription>
              {account === null
                ? "Find this transaction ID in the receiving account's own statement before you confirm."
                : `Find this transaction ID in the ${account.label} statement for ${account.number} before you confirm.`}
            </AlertDescription>
          </Alert>
        ) : undefined
      }
      attributes={attributes}
      groups={
        isSubmitted
          ? [submission, paymentGroup, historyGroup]
          : [paymentGroup, historyGroup]
      }
      footer={
        payment.reviewable || (isSuccessful && refundable(payment) > 0) ? (
          <>
            {error === null ? null : (
              <p className="text-destructive text-sm" role="alert">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              {payment.reviewable ? (
                <>
                  <Button
                    className="flex-1"
                    disabled={pending}
                    onClick={onConfirm}
                  >
                    {pending ? "Confirming…" : "Confirm payment"}
                  </Button>
                  <Button
                    className="flex-1"
                    variant="destructive"
                    disabled={pending}
                    onClick={onReject}
                  >
                    Reject…
                  </Button>
                </>
              ) : (
                <Button
                  className="flex-1"
                  variant="outline"
                  disabled={pending}
                  onClick={onRefund}
                >
                  Record refund…
                </Button>
              )}
            </div>
          </>
        ) : undefined
      }
    />
  );
}

/**
 * A payment staff may confirm in bulk: one with no submission to check (cash on delivery)
 * that still waits for its decision. A submitted claim is checked one by one, against the
 * statement, so it never joins a bulk confirm.
 */
function bulkConfirmable(payment: Payment): boolean {
  return payment.reviewable && payment.takesNoSubmission;
}

/** The checkbox column of the bulk COD confirm, ahead of the queue's own columns. */
function selectColumn(
  rows: readonly Payment[],
  checked: ReadonlySet<string>,
  onToggle: (ids: readonly string[], on: boolean) => void
): DataTableColumn<Payment> {
  const eligible = rows.filter(bulkConfirmable).map((row) => row.id);
  const all = eligible.length > 0 && eligible.every((id) => checked.has(id));
  return {
    id: "select",
    header: (
      <Checkbox
        aria-label="Select every cash on delivery payment"
        checked={all}
        indeterminate={!all && eligible.some((id) => checked.has(id))}
        disabled={eligible.length === 0}
        onCheckedChange={(on) => {
          onToggle(eligible, on);
        }}
      />
    ),
    value: (payment) => checked.has(payment.id),
    cell: (payment) =>
      bulkConfirmable(payment) ? (
        // The row opens the panel on click; the box only selects.
        <span
          role="presentation"
          className="inline-flex"
          onClick={(event) => {
            event.stopPropagation();
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
          }}
        >
          <Checkbox
            aria-label={`Select ${reference(payment)}`}
            checked={checked.has(payment.id)}
            onCheckedChange={(on) => {
              onToggle([payment.id], on);
            }}
          />
        </span>
      ) : null,
  };
}

function Payments() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<StatusFilter>("submitted");
  // The open panel lives in the search params, so a link can open it and Back can leave it.
  const { payment: selectedId = null } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [dialog, setDialog] = useState<"reject" | "refund" | null>(null);
  // Back or Forward can swap the payment under an open dialog, which must not then act on
  // the payment that replaced it.
  const [dialogFor, setDialogFor] = useState(selectedId);
  if (dialogFor !== selectedId) {
    setDialogFor(selectedId);
    setDialog(null);
  }

  const [method, setMethod] = useState<string | null>(null);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());

  const { data, isFetching } = useQuery(paymentsQuery(status));
  const allRows = useMemo(() => data?.payments ?? [], [data]);
  const methods = useMemo(
    () => [...new Set(allRows.map((row) => row.method))].toSorted(),
    [allRows]
  );
  const rows = useMemo(
    () =>
      method === null
        ? allRows
        : allRows.filter((row) => row.method === method),
    [allRows, method]
  );
  const selectedRows = rows.filter(
    (row) => checked.has(row.id) && bulkConfirmable(row)
  );

  // The panel reads the detail route, which carries the events and refunds the list does
  // not. The list row fills the panel until that answer lands, and keeps the panel open
  // after a review moves the payment out of the current chip.
  const detail = useQuery({
    ...paymentQuery(selectedId ?? ""),
    enabled: selectedId !== null,
  });
  const [lastRow, setLastRow] = useState<Payment | undefined>();
  const listRow = [...rows, lastRow].find((row) => row?.id === selectedId);
  const selected =
    selectedId === null ? undefined : (detail.data?.payment ?? listRow);

  const chips = useMemo(
    () =>
      STATUS_FILTERS.map((filter) => ({
        count: data?.counts[filter.id],
        id: filter.id,
        label: filter.label,
      })),
    [data]
  );

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: LIST_KEY });
  };

  const settle = async (next: PaymentDetail) => {
    queryClient.setQueryData(paymentQuery(next.payment.id).queryKey, next);
    setDialog(null);
    await refresh();
  };

  // A review moves a payment out of `submitted`, so the sidebar's live count on the
  // Payments row drops. The shell owns that query; this page only marks it stale. A
  // refund leaves the status alone and does not touch the count.
  const refreshCount = async () => {
    await queryClient.invalidateQueries({
      queryKey: ["nav-count", "/payments"],
    });
  };

  // A 409 means another staff member reviewed this payment first. The page refetches,
  // then names the status the payment holds now.
  const lostRace = async (id: string) => {
    setDialog(null);
    await Promise.all([refresh(), refreshCount()]);
    const now = queryClient.getQueryData(paymentQuery(id).queryKey);
    notify.info("Someone else reviewed this payment first.", {
      description:
        now === undefined || now === null
          ? "The list shows its current status."
          : `It is now ${STATUS_LABEL[now.payment.status]}. The list shows its current status.`,
      duration: 8000,
    });
  };

  const review = useMutation({
    mutationFn: async (
      input:
        | { id: string; action: "confirm" }
        | { id: string; action: "reject"; reason: RejectReason; note: string }
    ) => {
      const res = await api.admin.payment.payments[":id"].review.$post({
        json:
          input.action === "confirm"
            ? { action: "confirm" }
            : {
                action: "reject",
                reason: input.reason,
                ...(input.note.trim() === "" ? {} : { note: input.note }),
              },
        param: { id: input.id },
      });
      if (res.status === 409) {
        throw new ReviewConflictError();
      }
      const body = await res.json();
      if (res.status !== 200 || !("payment" in body)) {
        throw new Error(errorMessage(body, "The review did not go through."));
      }
      return body;
    },
    onError: async (error, input) => {
      if (error instanceof ReviewConflictError) {
        await lostRace(input.id);
      }
    },
    onSuccess: async (next, input) => {
      await Promise.all([settle(next), refreshCount()]);
      const { payment } = next;
      notify.success(
        input.action === "confirm" ? "Payment confirmed" : "Payment rejected",
        {
          description: `The payment of ${money(payment.amount, payment.currency)} is now ${STATUS_LABEL[payment.status]}.`,
        }
      );
    },
  });

  const refund = useMutation({
    mutationFn: async (input: { id: string; amount: number; note: string }) => {
      const res = await api.admin.payment.payments[":id"].refunds.$post({
        json: {
          amount: input.amount,
          ...(input.note.trim() === "" ? {} : { note: input.note }),
        },
        param: { id: input.id },
      });
      const body = await res.json();
      if (res.status !== 200 || !("payment" in body)) {
        throw new Error(errorMessage(body, "The refund was not recorded."));
      }
      return body;
    },
    onSuccess: async (next, input) => {
      await settle(next);
      const { payment } = next;
      notify.success("Refund recorded", {
        description: `${money(input.amount, payment.currency)} went back. The payment of ${money(payment.amount, payment.currency)} is still ${STATUS_LABEL[payment.status]}.`,
      });
    },
  });

  // Bulk COD confirm: one review call per payment, in order, so each writes its own event
  // and audit row exactly as a single confirm does. A payment someone else decided first
  // answers 409 and is counted, not retried. `bulkConfirmed` counts outside the mutation
  // function, so a run that throws part way (the api went unreachable) still says how far
  // it got.
  const bulkConfirmed = useRef(0);
  const bulk = useMutation({
    mutationFn: async (ids: readonly string[]) => {
      bulkConfirmed.current = 0;
      const failed: string[] = [];
      for (const id of ids) {
        const res = await api.admin.payment.payments[":id"].review.$post({
          json: { action: "confirm" },
          param: { id },
        });
        if (res.status === 200) {
          bulkConfirmed.current += 1;
        } else {
          failed.push(id);
        }
      }
      return { confirmed: bulkConfirmed.current, failed };
    },
    onError: (_error, ids) => {
      const confirmed = bulkConfirmed.current;
      notify.error("The bulk confirm stopped", {
        description: `${String(confirmed)} of ${String(ids.length)} cash payments were confirmed before the error. The list shows their current status.`,
      });
    },
    // Either way some rows may have changed, so the list and the count reload, and the
    // selection clears because a confirmed row is no longer pending.
    onSettled: async () => {
      setChecked(new Set());
      await Promise.all([refresh(), refreshCount()]);
    },
    onSuccess: ({ confirmed, failed }) => {
      const title =
        confirmed === 1
          ? "1 cash payment confirmed"
          : `${String(confirmed)} cash payments confirmed`;
      if (failed.length === 0) {
        notify.success(title);
      } else {
        notify.error(title, {
          description: `${String(failed.length)} could not be confirmed. The list shows their current status.`,
        });
      }
    },
  });

  const toggle = (ids: readonly string[], on: boolean) => {
    setChecked((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) {
          next.add(id);
        } else {
          next.delete(id);
        }
      }
      return next;
    });
  };

  const reviewError =
    review.error === null ||
    review.error instanceof ReviewConflictError ||
    review.variables?.id !== selectedId
      ? null
      : review.error.message;

  const select = (row?: Payment) => {
    review.reset();
    refund.reset();
    setDialog(null);
    setLastRow(row);
    void navigate({
      replace: true,
      search: (current) => ({ ...current, payment: row?.id }),
    });
  };

  const unopened =
    selectedId !== null &&
    selected === undefined &&
    (detail.data === null || detail.isError) ? (
      <UnopenedPaymentPanel
        id={selectedId}
        error={detail.error?.message ?? null}
        onClose={() => {
          select();
        }}
        onRetry={() => {
          void detail.refetch();
        }}
      />
    ) : undefined;

  return (
    <PageLayout
      detailLabel={
        selected === undefined ? "Payment not opened" : reference(selected)
      }
      onDetailClose={() => {
        select();
      }}
      detail={
        selected === undefined ? (
          unopened
        ) : (
          <>
            <PaymentDetailView
              payment={selected}
              detail={detail.data ?? undefined}
              pending={review.isPending || refund.isPending}
              error={dialog === null ? reviewError : null}
              onClose={() => {
                select();
              }}
              onConfirm={() => {
                review.mutate({ action: "confirm", id: selected.id });
              }}
              onReject={() => {
                review.reset();
                setDialog("reject");
              }}
              onRefund={() => {
                refund.reset();
                setDialog("refund");
              }}
            />

            {/* Keyed, so a typed reason or amount never moves to another payment. */}
            <RejectDialog
              key={`reject-${selected.id}`}
              payment={selected}
              open={dialog === "reject"}
              pending={review.isPending}
              error={dialog === "reject" ? reviewError : null}
              onCancel={() => {
                setDialog(null);
              }}
              onReject={(reason, note) => {
                review.mutate({
                  action: "reject",
                  id: selected.id,
                  note,
                  reason,
                });
              }}
            />

            <RefundDialog
              key={`refund-${selected.id}`}
              payment={selected}
              open={dialog === "refund"}
              pending={refund.isPending}
              error={refund.error?.message ?? null}
              onCancel={() => {
                setDialog(null);
              }}
              onRefund={(amount, note) => {
                refund.mutate({ amount, id: selected.id, note });
              }}
            />
          </>
        )
      }
    >
      <PageHeader
        title="Payments"
        description="One-time payments from every installed provider"
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={isFetching}
            onClick={() => {
              void refresh();
            }}
          >
            <RefreshCwIcon data-icon="inline-start" />
            {isFetching ? "Refreshing…" : "Refresh"}
          </Button>
        }
      />

      <div className="border-border flex shrink-0 items-center gap-2 overflow-x-auto border-b px-(--page-gutter) py-2">
        <FilterChips
          chips={chips}
          selectedId={status}
          label="Filter payments by status"
          onSelect={(id) => {
            // The chips are literal ids out of STATUS_FILTERS.
            select();
            setChecked(new Set());
            setStatus(id as StatusFilter);
          }}
        />
        {methods.length > 1 ? (
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <span className="text-muted-foreground text-sm">Method</span>
            <Select
              items={[
                { label: "All methods", value: null },
                ...methods.map((id) => ({ label: methodLabel(id), value: id })),
              ]}
              value={method}
              onValueChange={(next: string | null) => {
                setChecked(new Set());
                setMethod(next);
              }}
            >
              <SelectTrigger aria-label="Method" size="sm" className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={null}>All methods</SelectItem>
                {methods.map((id) => (
                  <SelectItem key={id} value={id}>
                    {methodLabel(id)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        ) : null}
      </div>

      <DataTable
        caption="Payments, with the amount asked, the transaction ID the shopper gave, and the status."
        columns={
          status === "successful"
            ? SETTLED_COLUMNS
            : status === "pending"
              ? [selectColumn(rows, checked, toggle), ...QUEUE_COLUMNS]
              : QUEUE_COLUMNS
        }
        rows={rows}
        rowId={(row) => row.id}
        selectedId={selectedId}
        onRowClick={select}
        emptyState={
          status === "submitted" ? (
            <span className="flex flex-col items-center gap-1 py-6">
              <span className="text-foreground text-sm font-semibold">
                No payments wait for review
              </span>
              <span>
                A payment appears here when a shopper submits a transaction ID.
              </span>
            </span>
          ) : (
            `No ${STATUS_LABEL[status].toLowerCase()} payments.`
          )
        }
      />

      {selectedRows.length > 0 ? (
        <div
          role="region"
          aria-label="Selected payments"
          className="border-border bg-card flex shrink-0 items-center justify-between gap-3 border-t px-(--page-gutter) py-2.5"
        >
          <span className="text-sm font-medium tabular-nums">
            {selectedRows.length} selected
            {selectedRows.every(
              (row) => row.currency === selectedRows[0]?.currency
            )
              ? `, ${money(
                  selectedRows.reduce((sum, row) => sum + row.amount, 0),
                  selectedRows[0]?.currency ?? "USD"
                )}`
              : ""}
          </span>
          <span className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={bulk.isPending}
              onClick={() => {
                setChecked(new Set());
              }}
            >
              Clear
            </Button>
            <Button
              size="sm"
              disabled={bulk.isPending}
              onClick={() => {
                bulk.mutate(selectedRows.map((row) => row.id));
              }}
            >
              {bulk.isPending ? "Confirming…" : "Confirm cash received"}
            </Button>
          </span>
        </div>
      ) : null}
    </PageLayout>
  );
}

// A 403 is a real answer here, not only a down api: every route is role-gated on the
// server as well as in the shell.
function PaymentsError({ error, reset }: ErrorComponentProps) {
  return (
    <PageLayout>
      <PageHeader
        title="Payments"
        description="The payment list did not load."
        actions={
          <Button variant="outline" size="sm" onClick={reset}>
            <RefreshCwIcon data-icon="inline-start" />
            Try again
          </Button>
        }
      />

      <div className="min-h-0 flex-1 overflow-auto p-4">
        <div
          role="alert"
          className="border-border text-muted-foreground max-w-2xl rounded-xl border p-4 text-sm"
        >
          {/* `error` is typed `unknown` by the router, so read the message through a
              guard rather than assume an Error reached here. */}
          {error instanceof Error ? error.message : String(error)} GET
          /admin/payment/payments answers 403 unless the signed-in account has
          the admin role, and 500 when PAYMENT_PROVIDER names no installed
          provider.
        </div>
      </div>
    </PageLayout>
  );
}
