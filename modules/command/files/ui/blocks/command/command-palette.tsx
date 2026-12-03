import type { LucideIcon } from "lucide-react";
import type * as React from "react";
import { useState } from "react";

import {
  Command,
  CommandCollection,
  CommandDialog,
  CommandDialogPopup,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from "@repo/ui/components/shell/command";
import { Kbd, KbdGroup } from "@repo/ui/components/shell/kbd";
import { Keycaps } from "@repo/ui/blocks/command/keycaps";
import { formatKeycaps, OVERLAY_ATTRIBUTE } from "@repo/ui/lib/command/engine";
import { filterPalette, splitMatches } from "@repo/ui/lib/command/filter";
import type { FilteredRow } from "@repo/ui/lib/command/filter";
import type { RecordGroup } from "@repo/ui/lib/command/record-search";
import type {
  PaletteGroup,
  Platform,
  ResolvedCommand,
} from "@repo/ui/lib/command/registry";
import type { RecordResult } from "@repo/ui/lib/shell/record-search";

// The command palette: a search row, the commands in their fixed groups, and a footer of
// key hints. It is presentational. The container hands it the groups and runs the row a
// person picks; this file only filters, draws and reports.
//
// Placement follows the approved mockup (plan 0084, Phase 1): 576 px wide, 12vh from the
// top from 640 px up and 8 px from the top below it, never stuck to the bottom. The list
// stops at min(480px, 60vh) and scrolls.
//
// Record results (plan 0130, Phase 5) sit above the commands, one group per search source.
// The container searches the sources; this file draws what it hands in.

/** The popup's own placement, on top of the shell `CommandDialogPopup` defaults. */
const POPUP_PLACEMENT =
  // The shell viewport pads max(16px, 4vh) above and 16px beside the popup below 640 px,
  // and 10vh above it from 640 px up. These margins move the popup to the mockup's 8px
  // and 12vh; the popup's height is the 48 px search row, the list and the 40 px footer.
  "max-h-[calc(min(30rem,60vh)+5.5rem)] max-sm:mt-[calc(--spacing(2)-max(--spacing(4),4vh))] max-sm:w-[calc(100%+--spacing(4))] max-sm:max-w-none sm:mt-[2vh]";

/** A record result as a palette row. `value` is unique across every row of the palette. */
interface RecordRow {
  value: string;
  label: string;
  record: RecordResult;
}

type PaletteRow = FilteredRow | RecordRow;

const NO_RECORDS: readonly RecordGroup[] = [];

interface PaletteSection {
  key: string;
  label: string;
  items: PaletteRow[];
}

function isRecordRow(row: PaletteRow): row is RecordRow {
  return "record" in row;
}

function recordSections(groups: readonly RecordGroup[]): PaletteSection[] {
  return groups.map(({ source, results }) => ({
    key: `record:${source.id}`,
    label: source.label,
    items: results.map((record) => ({
      value: `record:${source.id}:${record.id}`,
      label: record.title,
      record,
    })),
  }));
}

function RecordItem({
  record,
  icon: Icon,
}: {
  record: RecordResult;
  icon: LucideIcon | undefined;
}): React.ReactElement {
  return (
    <>
      {Icon === undefined ? (
        <span aria-hidden="true" className="size-4 shrink-0" />
      ) : (
        <Icon aria-hidden="true" />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{record.title}</span>
        {record.subtitle === undefined ? null : (
          <span className="text-muted-foreground truncate text-xs">
            {record.subtitle}
          </span>
        )}
      </span>
    </>
  );
}

function Row({
  row,
  platform,
}: {
  row: FilteredRow;
  platform: Platform;
}): React.ReactElement {
  const { command, steps } = row.entry;
  const Icon = command.icon;
  return (
    <>
      {Icon === undefined ? (
        <span aria-hidden="true" className="size-4 shrink-0" />
      ) : (
        <Icon aria-hidden="true" />
      )}
      <span className="min-w-0 flex-1 truncate">
        {splitMatches(command.title, row.ranges).map((part, index) =>
          part.matched ? (
            <span
              // Parts of one title never reorder, so the position is a stable key.
              key={`${String(index)}:${part.text}`}
              className="decoration-muted-foreground font-semibold underline underline-offset-3"
            >
              {part.text}
            </span>
          ) : (
            <span key={`${String(index)}:${part.text}`}>{part.text}</span>
          )
        )}
      </span>
      {command.active?.() === true ? (
        // The current choice of a set, such as the theme in use, in place of a keycap.
        <span className="text-muted-foreground text-xs">Current</span>
      ) : steps === null ? null : (
        <Keycaps steps={formatKeycaps(steps, platform)} />
      )}
    </>
  );
}

export function CommandPalette({
  open,
  onOpenChange,
  groups,
  platform,
  onRun,
  onShowShortcuts,
  pageExample,
  records = NO_RECORDS,
  noRecordMatch = null,
  onQueryChange,
  onOpenRecord,
  recordIcon,
  searchesRecords = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: readonly PaletteGroup[];
  platform: Platform;
  /** Runs the row a person picks. The container closes the palette first. */
  onRun: (entry: ResolvedCommand) => void;
  /** Opens the shortcut sheet, for `?` typed into an empty search. */
  onShowShortcuts: () => void;
  /** A page name the empty state suggests, such as "users". */
  pageExample?: string;
  /** The record groups found for the current query, drawn above the commands. */
  records?: readonly RecordGroup[];
  /** The query no source found a record for, for the one muted line; `null` hides it. */
  noRecordMatch?: string | null;
  /** Reports every change of the search text, so the container can search records. */
  onQueryChange?: (query: string) => void;
  /** Opens the record a person picks. The container closes the palette first. */
  onOpenRecord?: (record: RecordResult) => void;
  /** The icon a record row shows. */
  recordIcon?: (to: string) => LucideIcon | undefined;
  /** True when the app has a search source, so the input searches records too. */
  searchesRecords?: boolean;
}): React.ReactElement {
  const [query, setQuery] = useState("");

  const writeQuery = (value: string): void => {
    setQuery(value);
    onQueryChange?.(value);
  };

  const shownRecords = recordSections(records);
  const all: PaletteSection[] = [...shownRecords, ...filterPalette(groups, "")];
  const filtered: PaletteSection[] = [
    ...shownRecords,
    ...filterPalette(groups, query),
  ];

  const changeOpen = (next: boolean): void => {
    if (!next) {
      writeQuery("");
    }
    onOpenChange(next);
  };

  const changeQuery = (value: string): void => {
    // `?` on an empty search opens the sheet, as the footer and the empty state say.
    if (query === "" && value === "?") {
      writeQuery("");
      onShowShortcuts();
      return;
    }
    writeQuery(value);
  };

  const run = (entry: ResolvedCommand): void => {
    writeQuery("");
    onRun(entry);
  };

  const openRecord = (record: RecordResult): void => {
    writeQuery("");
    onOpenRecord?.(record);
  };

  return (
    <CommandDialog open={open} onOpenChange={changeOpen}>
      <CommandDialogPopup
        aria-label="Command palette"
        className={POPUP_PLACEMENT}
        // The engine's dialog guard skips a popup that carries OVERLAY_ATTRIBUTE.
        {...{ [OVERLAY_ATTRIBUTE]: "" }}
      >
        <Command
          items={all}
          filteredItems={filtered}
          value={query}
          onValueChange={changeQuery}
        >
          <div className="border-border flex h-12 shrink-0 items-center border-b pe-3.5 *:first:flex-1 *:first:px-1.5 *:first:py-0">
            <CommandInput
              aria-label={
                searchesRecords
                  ? "Search records or commands"
                  : "Search commands"
              }
              placeholder="Type a command or search…"
            />
            <Kbd className="max-sm:hidden">Esc</Kbd>
          </div>
          {noRecordMatch === null ? null : (
            <p className="text-muted-foreground px-4 pt-3 pb-1 text-sm">
              No records match “{noRecordMatch}”.
            </p>
          )}
          <CommandEmpty className="not-empty:px-4 not-empty:pt-9 not-empty:pb-10">
            <span className="text-foreground mb-1 block font-medium">
              No commands match “{query}”
            </span>
            {pageExample === undefined ? null : (
              <>Try a page name, such as “{pageExample}”, or press </>
            )}
            {pageExample === undefined ? <>Press </> : null}
            <Kbd>?</Kbd> for every shortcut.
          </CommandEmpty>
          <CommandList className="not-empty:p-1.5">
            {(group: PaletteSection) => (
              <CommandGroup key={group.key} items={group.items}>
                <CommandGroupLabel className="px-2 pt-2 pb-1">
                  {group.label}
                </CommandGroupLabel>
                <CommandCollection>
                  {(row: PaletteRow) =>
                    isRecordRow(row) ? (
                      <CommandItem
                        key={row.value}
                        value={row}
                        onClick={() => {
                          openRecord(row.record);
                        }}
                        className="data-highlighted:[&>svg]:text-foreground [&>svg]:text-muted-foreground min-h-8.5 gap-2.5 py-1.5 [&>svg]:size-4 [&>svg]:shrink-0"
                      >
                        <RecordItem
                          record={row.record}
                          icon={recordIcon?.(row.record.to)}
                        />
                      </CommandItem>
                    ) : (
                      <CommandItem
                        key={row.entry.command.id}
                        value={row}
                        onClick={() => {
                          run(row.entry);
                        }}
                        className="data-highlighted:[&>svg]:text-foreground [&>svg]:text-muted-foreground h-8.5 gap-2.5 py-0 sm:min-h-8.5 [&>svg]:size-4 [&>svg]:shrink-0"
                      >
                        <Row row={row} platform={platform} />
                      </CommandItem>
                    )
                  }
                </CommandCollection>
              </CommandGroup>
            )}
          </CommandList>
          <CommandFooter className="h-10 shrink-0 justify-start gap-4 px-3.5 py-0">
            <span className="flex items-center gap-1.5">
              <KbdGroup>
                <Kbd>↑</Kbd>
                <Kbd>↓</Kbd>
              </KbdGroup>
              Move
            </span>
            <span className="flex items-center gap-1.5">
              <Kbd>↵</Kbd>
              Run
            </span>
            <span className="flex items-center gap-1.5 max-sm:hidden">
              <Kbd>Esc</Kbd>
              Close
            </span>
            <span className="flex-1" />
            <span className="flex items-center gap-1.5 max-sm:hidden">
              <Kbd>?</Kbd>
              All shortcuts
            </span>
          </CommandFooter>
        </Command>
      </CommandDialogPopup>
    </CommandDialog>
  );
}
