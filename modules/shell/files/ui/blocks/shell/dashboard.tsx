import { SearchIcon } from "lucide-react";
import type * as React from "react";
import { Fragment, useEffect, useState } from "react";

import { config } from "@repo/config";
import { Kbd, KbdGroup } from "@repo/ui/components/shell/kbd";
import type { ShellLink } from "@repo/ui/containers/shell/shell-nav";
import { useShortcutHints } from "@repo/ui/lib/shell/commands";
import type { ShortcutHints } from "@repo/ui/lib/shell/commands";
import { greeting } from "@repo/ui/lib/shell/greeting";
import { dashboardChips } from "@repo/ui/lib/shell/nav-counts";
import type { LiveCounts, NavCountChip } from "@repo/ui/lib/shell/nav-counts";
import {
  orderQuickActions,
  quickActionLabel,
} from "@repo/ui/lib/shell/quick-actions";
import type { QuickAction } from "@repo/ui/lib/shell/quick-actions";

// The first screen of an app: a greeting, a box that opens the palette, one chip per
// queue with work in it, and the quick actions. The app hands in its nav data and its
// live counts; the block reads the `command` module through `useShortcutHints`. Without
// that module the box and the keycaps hide, and the greeting, the chips and the row
// actions still render, because they read only the app's own data.

const ROW =
  "hover:bg-accent focus-visible:bg-accent flex h-12 w-full items-center gap-3 px-4 text-start text-sm outline-none";

/** How often the greeting reads the clock again, so a tab left open past noon follows. */
const HOUR_TICK_MS = 60_000;

/** The local hour, read again every `HOUR_TICK_MS`. */
function useHour(): number {
  const [hour, setHour] = useState(() => new Date().getHours());
  useEffect(() => {
    const timer = setInterval(() => {
      setHour(new Date().getHours());
    }, HOUR_TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return hour;
}

/** Keycaps drawn side by side, one group per step: `G` `U`. */
function Steps({ steps }: { steps: readonly (readonly string[])[] }) {
  return (
    <KbdGroup className="ms-auto">
      {steps.map((caps, step) => (
        <Fragment key={`${String(step)}:${caps.join("+")}`}>
          {caps.map((cap) => (
            <Kbd key={cap}>{cap}</Kbd>
          ))}
        </Fragment>
      ))}
    </KbdGroup>
  );
}

/** The commands the `command` module marks as quick actions, as dashboard rows. */
function commandActions(hints: ShortcutHints | null): QuickAction[] {
  return (hints?.quickActions ?? []).flatMap((command) =>
    command.quickAction === undefined
      ? []
      : [
          {
            key: command.id,
            label: quickActionLabel(command.title, command.quickAction),
            icon: command.icon,
            shortcut: command.shortcut,
            run: () => {
              command.run({ source: "dashboard" });
            },
          },
        ]
  );
}

function ActionRow({
  action,
  hints,
  link: Link,
}: {
  action: QuickAction;
  hints: ShortcutHints | null;
  link: ShellLink;
}) {
  const Icon = action.icon;
  const content = (
    <>
      {Icon === undefined ? null : (
        <Icon aria-hidden="true" className="text-muted-foreground size-4" />
      )}
      <span className="min-w-0 flex-1 truncate">{action.label}</span>
      {hints === null || action.shortcut === undefined ? null : (
        <Steps steps={hints.keycaps(action.shortcut)} />
      )}
    </>
  );
  return action.to === undefined ? (
    <button
      type="button"
      className={ROW}
      onClick={() => {
        action.run?.();
      }}
    >
      {content}
    </button>
  ) : (
    <Link to={action.to} exact={false} className={ROW}>
      {content}
    </Link>
  );
}

export function Dashboard({
  name,
  countSources,
  counts,
  actions,
  order,
  link: Link,
}: {
  /** The session's name; the greeting adds its first word. */
  name?: string | null;
  /** The app's NAV_COUNTS; an entry with a `chip` gets one while its count is above 0. */
  countSources: readonly {
    readonly to: string;
    readonly chip?: NavCountChip;
  }[];
  /** Live counts keyed by a row's `to`, as the sidebar reads them. */
  counts: LiveCounts;
  /** The app's own quick actions, from `quickActionRows`. */
  actions: readonly QuickAction[];
  /** The action keys in the order the list shows them; the rest follow. */
  order: readonly string[];
  link: ShellLink;
}): React.ReactElement {
  const hints = useShortcutHints();
  const hour = useHour();
  const chips = dashboardChips(countSources, counts, config.app.locale);
  const rows = orderQuickActions([...actions, ...commandActions(hints)], order);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto p-(--page-gutter)">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 pt-[8vh] pb-8 md:pt-[16vh]">
        <h1 className="text-center text-2xl font-semibold tracking-tight">
          {greeting(hour, name)}
        </h1>

        {hints === null ? null : (
          <button
            type="button"
            onClick={() => {
              hints.openPalette();
            }}
            className="border-input bg-background text-muted-foreground hover:bg-accent/50 focus-visible:ring-ring flex h-12 w-full items-center gap-3 rounded-lg border px-4 text-start text-base outline-none focus-visible:ring-2"
          >
            <SearchIcon aria-hidden="true" className="size-4" />
            <span className="flex-1">Search or run a command</span>
            <Steps steps={hints.paletteKeycaps} />
          </button>
        )}

        {chips.length === 0 ? null : (
          <ul aria-label="Needs attention" className="flex flex-wrap gap-2">
            {chips.map((chip) => (
              <li key={chip.to}>
                <Link
                  to={chip.to}
                  exact={false}
                  className="border-border hover:bg-accent focus-visible:ring-ring inline-flex h-8 items-center rounded-full border px-3 text-sm tabular-nums outline-none focus-visible:ring-2"
                >
                  {chip.text}
                </Link>
              </li>
            ))}
          </ul>
        )}

        {rows.length === 0 ? null : (
          <ul
            aria-label="Quick actions"
            className="border-border divide-border divide-y overflow-hidden rounded-lg border"
          >
            {rows.map((action) => (
              <li key={action.key}>
                <ActionRow action={action} hints={hints} link={Link} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
