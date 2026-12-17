import { useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { CheckIcon, CopyIcon, TriangleAlertIcon } from "lucide-react";

import { ui } from "@web/content/landing";
import { interpolate } from "@web/lib/interpolate";
import { cn } from "@web/lib/utils";

import {
  COPY_BUTTON,
  COPY_ICON,
  STRIP,
  TAB,
  TAB_ACTIVE,
  TAB_INACTIVE,
} from "./command-strip";

// The page's primary call to action: a bordered mono field holding one command, with a
// solid Copy button flush against its right edge (the `command-field` component in
// apps/web/DESIGN.md). Both share the 2.5rem height and square corners. `size="lg"` is
// the hero's field: 3rem tall, wider, with a larger command (`command-field-lg` in
// DESIGN.md).
//
// THE ONE ISLAND THIS FILE ADDS. index.astro renders it with `client:visible`, so the
// copy handler hydrates only once the field scrolls into view and never competes with
// the first paint. Rendered without a directive (a block's default) it is plain HTML:
// the command stays selectable text, and the button does nothing.
//
// The copied state swaps the icon and the label in place. The button keeps a minimum
// width that fits every label, so the field never moves. A polite live region
// announces the copy, and the button returns to rest after COPIED_MS. A refused
// clipboard (a plain-HTTP origin has no `navigator.clipboard`, a denied permission)
// selects the text, shows the failed state for the same time, and announces how to copy
// it by hand.
//
// With `agentPrompt` the field gains a strip with two tabs, "Agent prompt" first and
// "CLI", and one small Copy button at its right end. The text below gets the full width.
// Both panels share one grid cell and the hidden one keeps its box, so switching tabs
// never changes the field's height. Option B of mockup round 2 of plan 0125, approved
// 2026-11-25.

const COPIED_MS = 2000;

// Each icon mounts fresh when the state flips, so it settles in from a little smaller.
const ICON_SWAP =
  "motion-safe:transition-[opacity,scale] motion-safe:duration-150 motion-safe:ease-out-soft motion-safe:starting:scale-75 motion-safe:starting:opacity-0";

type Tab = "agent" | "cli";

const TABS: Tab[] = ["agent", "cli"];

const TAB_LABELS: Record<Tab, string> = {
  agent: ui.commandField.agentTab,
  cli: ui.commandField.cliTab,
};

export interface CommandFieldProps {
  command: string;
  /** The glyph before the command. Decorative. */
  prompt?: string;
  /** A prompt for an AI agent. With one, the field opens on an "Agent prompt" tab. */
  agentPrompt?: string;
  /** `lg` is the hero's taller field. */
  size?: "md" | "lg";
  className?: string;
}

export function CommandField({
  command,
  prompt = ">",
  agentPrompt,
  size = "md",
  className,
}: CommandFieldProps) {
  const large = size === "lg";
  const [tab, setTab] = useState<Tab>(
    agentPrompt === undefined ? "cli" : "agent"
  );
  // The tab whose text is on the clipboard, so the announcement names what was copied.
  const [copied, setCopied] = useState<Tab | null>(null);
  const [failed, setFailed] = useState(false);
  const commandRef = useRef<HTMLElement>(null);
  const promptRef = useRef<HTMLElement>(null);
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();

  function selectCommand() {
    const node = (tab === "agent" ? promptRef : commandRef).current;
    const selection = globalThis.getSelection();
    if (!node || !selection) {
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  async function copy() {
    const copying = tab;
    try {
      await navigator.clipboard.writeText(
        copying === "agent" && agentPrompt !== undefined ? agentPrompt : command
      );
    } catch {
      // A missing API throws inside the try, so it lands here like a refused one.
      selectCommand();
      show(null, true);
      return;
    }
    show(copying, false);
  }

  function show(next: Tab | null, refused: boolean) {
    setCopied(next);
    setFailed(refused);
    // A second press restarts the delay. No unmount cleanup: an island lives as long as
    // the page, and a late setState on an unmounted component is a no-op in React 19.
    if (timer.current !== null) {
      clearTimeout(timer.current);
    }
    timer.current = setTimeout(() => {
      setCopied(null);
      setFailed(false);
    }, COPIED_MS);
  }

  // A copied label left over from the other tab would name the wrong text.
  function select(next: Tab) {
    if (timer.current !== null) {
      clearTimeout(timer.current);
    }
    setCopied(null);
    setFailed(false);
    setTab(next);
  }

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    const index = TABS.indexOf(tab);
    const targets: Record<string, Tab | undefined> = {
      ArrowLeft: TABS[(index + TABS.length - 1) % TABS.length],
      ArrowRight: TABS[(index + 1) % TABS.length],
      Home: TABS[0],
      End: TABS.at(-1),
    };
    const next = targets[event.key];
    if (next === undefined) {
      return;
    }
    event.preventDefault();
    select(next);
    tabRefs.current[next]?.focus();
  }

  if (agentPrompt !== undefined) {
    const panels: Record<Tab, { text: string; ref: typeof commandRef }> = {
      agent: { text: agentPrompt, ref: promptRef },
      cli: { text: command, ref: commandRef },
    };
    return (
      <div
        className={cn(
          "border-border bg-card flex w-full flex-col border",
          large ? "max-w-2xl" : "max-w-xl",
          className
        )}
      >
        <div className={STRIP}>
          <div
            role="tablist"
            aria-label={ui.commandField.tabsLabel}
            className="flex min-w-0 gap-1"
          >
            {TABS.map((name) => (
              <button
                key={name}
                ref={(node) => {
                  tabRefs.current[name] = node;
                }}
                type="button"
                role="tab"
                id={`${id}-${name}-tab`}
                aria-selected={tab === name}
                aria-controls={`${id}-${name}-panel`}
                tabIndex={tab === name ? 0 : -1}
                onClick={() => select(name)}
                onKeyDown={onTabKey}
                className={cn(TAB, tab === name ? TAB_ACTIVE : TAB_INACTIVE)}
              >
                {TAB_LABELS[name]}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={copy}
            aria-label={
              tab === "agent"
                ? ui.commandField.copyPromptLabel
                : interpolate(ui.commandField.copyLabel, { command })
            }
            className={cn(COPY_BUTTON, "press")}
          >
            {failed ? (
              <TriangleAlertIcon
                aria-hidden="true"
                className={cn(ICON_SWAP, COPY_ICON)}
              />
            ) : copied === null ? (
              <CopyIcon
                aria-hidden="true"
                className={cn(ICON_SWAP, COPY_ICON)}
              />
            ) : (
              <CheckIcon
                aria-hidden="true"
                className={cn(ICON_SWAP, COPY_ICON)}
              />
            )}
            <span aria-hidden="true">
              {failed
                ? ui.commandField.failed
                : copied === null
                  ? ui.commandField.copy
                  : ui.commandField.copied}
            </span>
          </button>
        </div>
        <div className="grid min-w-0 grid-cols-1">
          {TABS.map((name) => (
            <p
              key={name}
              role="tabpanel"
              id={`${id}-${name}-panel`}
              aria-labelledby={`${id}-${name}-tab`}
              tabIndex={tab === name ? 0 : -1}
              className={cn(
                "focus-visible:outline-ring flex min-w-0 gap-2 px-3 py-3 font-mono text-[0.8125rem] [grid-area:1/1] focus-visible:outline-2 focus-visible:-outline-offset-2 sm:px-4 sm:text-sm",
                large && "sm:gap-3",
                name === "agent"
                  ? "items-start wrap-break-word"
                  : "items-center overflow-x-auto whitespace-nowrap",
                tab !== name && "invisible"
              )}
            >
              <span aria-hidden="true" className="text-highlight select-none">
                {prompt}
              </span>
              <code ref={panels[name].ref} className="text-foreground min-w-0">
                {panels[name].text}
              </code>
            </p>
          ))}
        </div>
        <span role="status" aria-live="polite" className="sr-only">
          {failed
            ? ui.commandField.failedAnnouncement
            : copied === "agent"
              ? ui.commandField.promptCopiedAnnouncement
              : copied === "cli"
                ? ui.commandField.copiedAnnouncement
                : ""}
        </span>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "border-border bg-card flex w-full items-stretch border",
        large ? "h-12 max-w-lg" : "h-10 max-w-md",
        className
      )}
    >
      <p
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 overflow-x-auto font-mono whitespace-nowrap",
          large
            ? "px-3 text-[0.8125rem] sm:gap-3 sm:px-4 sm:text-base"
            : "px-3 text-[0.8125rem] sm:text-sm"
        )}
      >
        <span aria-hidden="true" className="text-highlight select-none">
          {prompt}
        </span>
        <code ref={commandRef} className="text-foreground">
          {command}
        </code>
      </p>
      <button
        type="button"
        onClick={copy}
        aria-label={interpolate(ui.commandField.copyLabel, { command })}
        className={cn(
          "bg-primary text-primary-foreground focus-visible:outline-ring press -my-px -mr-px inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2",
          large
            ? "min-w-24 px-3 text-sm sm:min-w-28 sm:px-4"
            : "min-w-24 px-3 text-sm"
        )}
      >
        {failed ? (
          <TriangleAlertIcon
            aria-hidden="true"
            className={cn(ICON_SWAP, "size-4")}
          />
        ) : copied ? (
          <CheckIcon aria-hidden="true" className={cn(ICON_SWAP, "size-4")} />
        ) : (
          <CopyIcon aria-hidden="true" className={cn(ICON_SWAP, "size-4")} />
        )}
        <span aria-hidden="true">
          {failed
            ? ui.commandField.failed
            : copied
              ? ui.commandField.copied
              : ui.commandField.copy}
        </span>
      </button>
      <span role="status" aria-live="polite" className="sr-only">
        {failed
          ? ui.commandField.failedAnnouncement
          : copied
            ? ui.commandField.copiedAnnouncement
            : ""}
      </span>
    </div>
  );
}
