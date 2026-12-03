import { KeyboardIcon, SearchIcon } from "lucide-react";
import type * as React from "react";
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useMemo, useState } from "react";

import { CommandPalette } from "@repo/ui/blocks/command/command-palette";
import { Keycaps } from "@repo/ui/blocks/command/keycaps";
import { ShortcutHelp } from "@repo/ui/blocks/command/shortcut-help";
import { Button } from "@repo/ui/components/shell/button";
import { cn } from "@repo/ui/lib/utils";
import {
  formatKeycaps,
  usePendingSequences,
  usePlatform,
  useShortcutEngine,
} from "@repo/ui/lib/command/engine";
import type { EngineBinding } from "@repo/ui/lib/command/engine";
import {
  recordQuery,
  scheduleRecordSearch,
} from "@repo/ui/lib/command/record-search";
import type { RecordSearchOutcome } from "@repo/ui/lib/command/record-search";
import {
  COMMAND_KEYS,
  dropRegistration,
  isAvailable,
  mergeRegistrations,
  pageExample,
  paletteGroups,
  parseShortcut,
  pendingShortcuts,
  placeRegistration,
  quickActionCommands,
  resolveBindings,
  shortcutSections,
} from "@repo/ui/lib/command/registry";
import type {
  Chord,
  Platform,
  ReportOptions,
  ResolvedCommand,
} from "@repo/ui/lib/command/registry";
import {
  CommandRegistryContext,
  ShortcutHintsContext,
} from "@repo/ui/lib/shell/commands";
import type {
  Command,
  CommandRegistration,
  CommandRegistry,
  PendingShortcut,
  ShortcutHints,
} from "@repo/ui/lib/shell/commands";
import type { ShellExtension } from "@repo/ui/lib/shell/extensions";
import { useRecordSearch } from "@repo/ui/lib/shell/record-search";
import type {
  RecordSearch,
  RecordSearchSource,
} from "@repo/ui/lib/shell/record-search";

// The `command` module's root: the provider every `useCommands` call registers with, the
// two key bindings that open its views, the palette and the shortcut sheet, the key hints
// the shell chrome reads through `useShortcutHints`, and the header trigger. An app mounts
// it through its shell extension list:
//
//   export const shellExtensions = defineShellExtensions({
//     extensions: [...appShellExtensions],
//   });
//
// where the app's descriptor adds a `commandExtension()` row to the generated table when
// `command` is installed.

// Vite replaces `process.env.NODE_ENV` in client code at dev and build time. The
// declaration types it without pulling Node's types into a browser package.
declare const process: { env: { NODE_ENV?: string } };

/** In development a binding conflict throws; in production it warns once. */
const MODE: "development" | "production" =
  process.env.NODE_ENV === "production" ? "production" : "development";

const OPEN_PALETTE = COMMAND_KEYS.openPalette.id;
const SHOW_SHORTCUTS = COMMAND_KEYS.showShortcuts.id;

/** The palette never lists the command that opens it. */
const HIDDEN_FROM_PALETTE: ReadonlySet<string> = new Set([OPEN_PALETTE]);

/**
 * How a conflict or a repeated command id is reported: it throws in development and warns
 * once per page load in production. `warned` holds the faults already reported.
 */
const REPORT: ReportOptions = {
  mode: MODE,
  warn: (message) => {
    // oxlint-disable-next-line no-console -- a production conflict is a warning by design (plan 0084).
    console.warn(message);
  },
  warned: new Set<string>(),
};

type Overlay = "palette" | "shortcuts" | null;
/**
 * How long the first step of a sequence waits before its hints show, in milliseconds. A
 * person who knows `G R` types it inside this pause and never sees a hint.
 */
const HINT_DELAY_MS = 300;

const NO_PENDING: readonly PendingShortcut[] = [];

/**
 * The commands that continue the sequences in progress, once they have been in progress
 * for `HINT_DELAY_MS`. Empty at once when the sequence ends.
 */
function usePendingHints(
  bound: readonly ResolvedCommand[],
  platform: Platform
): readonly PendingShortcut[] {
  const ids = usePendingSequences();

  // The timer always runs and records which set of sequences it waited on. The hints show
  // once that record is the set still in progress, so a new set waits again and an ended
  // one hides at once, with no state set inside the effect itself. The record is the array
  // itself, not its joined ids: `usePendingSequences` returns a new array on every change,
  // so a sequence restarted inside the delay cannot match the record of the one before it.
  const [waited, setWaited] = useState<readonly string[] | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      setWaited(ids);
    }, HINT_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [ids]);
  const shown = ids.length > 0 && waited === ids;

  return useMemo(
    () => (shown ? pendingShortcuts(bound, ids, platform) : NO_PENDING),
    [shown, ids, bound, platform]
  );
}

const NO_SOURCES: readonly RecordSearchSource[] = [];

/**
 * The record groups the palette shows for `query`: the latest outcome, while it answers
 * the query in the box now. A result of an older query never shows, so Enter can never
 * open a record the box no longer asks for.
 */
function useRecordResults(
  search: RecordSearch | null,
  query: string
): RecordSearchOutcome | null {
  const [outcome, setOutcome] = useState<RecordSearchOutcome | null>(null);
  const sources = search?.sources ?? NO_SOURCES;
  const request = search?.request;
  useEffect(
    () =>
      request === undefined
        ? undefined
        : scheduleRecordSearch({
            text: query,
            sources,
            request,
            onOutcome: setOutcome,
          }),
    [query, sources, request]
  );
  const current = recordQuery(query);
  return outcome !== null && current !== null && outcome.query === current
    ? outcome
    : null;
}

interface CommandUi {
  openPalette: () => void;
  /** True when the app has a record search source, which changes the trigger's words. */
  searchesRecords: boolean;
  platform: Platform;
  /** The palette shortcut's parsed steps, for the trigger's keycaps. */
  paletteSteps: readonly Chord[];
}

const CommandUiContext = createContext<CommandUi | null>(null);

const PALETTE_SHORTCUT = COMMAND_KEYS.openPalette.shortcut;
const SHORTCUTS_SHORTCUT = COMMAND_KEYS.showShortcuts.shortcut;

function binding(
  entry: ResolvedCommand & { steps: readonly Chord[] }
): EngineBinding {
  return {
    id: entry.command.id,
    steps: entry.steps,
    available: () => isAvailable(entry.command),
    run: () => {
      entry.command.run({ source: "shortcut" });
    },
  };
}

function CommandProvider({
  children,
}: {
  children: ReactNode;
}): React.ReactElement {
  const [registrations, setRegistrations] = useState<
    readonly CommandRegistration[]
  >([]);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const platform = usePlatform();
  const recordSearch = useRecordSearch();
  const searchesRecords = (recordSearch?.sources.length ?? 0) > 0;
  // The palette's search text, mirrored here because the record search runs in this
  // container. The palette clears it whenever it closes or runs a row.
  const [paletteQuery, setPaletteQuery] = useState("");
  const records = useRecordResults(recordSearch, paletteQuery);

  // `register` keeps a registration's place when the same `useCommands` call registers
  // again: `useCommands` registers a changed list under the same id without unregistering
  // first, and `placeRegistration` replaces the entry where it stands. So rows of one owner
  // keep the order the screens mounted in, and the palette then ranks the owners by
  // `PALETTE_OWNER_ORDER` in registry.ts. The unregister removes only its own object, so
  // the one an earlier `register` returned does nothing once that entry is replaced.
  const registry = useMemo<CommandRegistry>(
    () => ({
      register: (registration) => {
        setRegistrations((current) => placeRegistration(current, registration));
        return () => {
          setRegistrations((current) =>
            dropRegistration(current, registration)
          );
        };
      },
    }),
    []
  );

  // The module's own two commands. They are commands like any other, so the palette, the
  // sheet and the conflict check all see them.
  const own = useMemo<CommandRegistration>(() => {
    const commands: Command[] = [
      {
        id: OPEN_PALETTE,
        title: "Open the command palette",
        group: "actions",
        keywords: ["search", "commands"],
        icon: SearchIcon,
        shortcut: PALETTE_SHORTCUT,
        run: () => {
          setOverlay((current) => (current === "palette" ? null : "palette"));
        },
      },
      {
        id: SHOW_SHORTCUTS,
        title: "Show keyboard shortcuts",
        group: "actions",
        keywords: ["help", "keys", "hotkeys"],
        icon: KeyboardIcon,
        shortcut: SHORTCUTS_SHORTCUT,
        quickAction: "Show all shortcuts",
        run: () => {
          setOverlay("shortcuts");
        },
      },
    ];
    return { id: "command", scope: "global", commands };
  }, []);

  const resolved = useMemo(
    () => mergeRegistrations([own, ...registrations], REPORT),
    [own, registrations]
  );
  const bound = useMemo(() => resolveBindings(resolved, REPORT), [resolved]);

  const groups = paletteGroups(resolved, HIDDEN_FROM_PALETTE);
  const sections = shortcutSections(bound);

  const paletteSteps = useMemo(() => parseShortcut(PALETTE_SHORTCUT), []);
  const shortcutsSteps = useMemo(() => parseShortcut(SHORTCUTS_SHORTCUT), []);

  useShortcutEngine({
    bindings: bound.flatMap((entry) =>
      entry.steps === null ? [] : [binding({ ...entry, steps: entry.steps })]
    ),
    overlay: {
      open: overlay !== null,
      bindings: [
        {
          id: OPEN_PALETTE,
          steps: paletteSteps,
          available: () => true,
          run: () => {
            setOverlay((current) => (current === "palette" ? null : "palette"));
          },
        },
        {
          id: SHOW_SHORTCUTS,
          steps: shortcutsSteps,
          available: () => true,
          run: () => {
            setOverlay((current) =>
              current === "shortcuts" ? null : "shortcuts"
            );
          },
        },
      ],
    },
  });

  const pending = usePendingHints(bound, platform);
  const hints = useMemo<ShortcutHints>(
    () => ({
      keycaps: (shortcut) => formatKeycaps(parseShortcut(shortcut), platform),
      pending,
      sheetKeycaps: formatKeycaps(shortcutsSteps, platform),
      openShortcuts: () => {
        setOverlay("shortcuts");
      },
      paletteKeycaps: formatKeycaps(paletteSteps, platform),
      openPalette: () => {
        setOverlay("palette");
      },
      quickActions: quickActionCommands(resolved),
    }),
    [pending, platform, shortcutsSteps, paletteSteps, resolved]
  );

  const ui = useMemo<CommandUi>(
    () => ({
      openPalette: () => {
        setOverlay("palette");
      },
      searchesRecords,
      platform,
      paletteSteps,
    }),
    [searchesRecords, platform, paletteSteps]
  );

  return (
    <CommandRegistryContext value={registry}>
      <CommandUiContext value={ui}>
        <ShortcutHintsContext value={hints}>{children}</ShortcutHintsContext>
        <CommandPalette
          open={overlay === "palette"}
          onOpenChange={(open) => {
            setOverlay(open ? "palette" : null);
          }}
          groups={groups}
          platform={platform}
          pageExample={pageExample(groups)}
          onRun={(entry) => {
            setOverlay(null);
            entry.command.run({ source: "palette" });
          }}
          onShowShortcuts={() => {
            setOverlay("shortcuts");
          }}
          searchesRecords={searchesRecords}
          records={records?.groups}
          noRecordMatch={records?.noMatch === true ? records.query : null}
          onQueryChange={setPaletteQuery}
          onOpenRecord={(record) => {
            setOverlay(null);
            recordSearch?.open(record.to);
          }}
          recordIcon={recordSearch?.iconFor}
        />
        <ShortcutHelp
          open={overlay === "shortcuts"}
          onOpenChange={(open) => {
            setOverlay(open ? "shortcuts" : null);
          }}
          sections={sections}
          platform={platform}
        />
      </CommandUiContext>
    </CommandRegistryContext>
  );
}

/**
 * The header trigger. From 640 px up it is a 256 to 320 px field that reads "Search records or
 * commands…" when the app has a search source and "Search commands…" when it has none,
 * with the palette's keycaps; below 640 px it is a 32 px icon button.
 */
function CommandTrigger(): React.ReactElement | null {
  const ui = useContext(CommandUiContext);
  if (ui === null) {
    return null;
  }
  const label = ui.searchesRecords
    ? "Search records or commands"
    : "Search commands";
  return (
    <>
      <Button
        variant="outline"
        // Sized so each label fits beside the "Ctrl K" keycaps at 14 px, with about 16 px to
        // spare: 256 px, or 320 px from 1024 px up for "Search records or commands…". Below
        // that the label truncates.
        className={cn(
          "text-muted-foreground hidden w-64 justify-start gap-2 ps-2.5 pe-1.5 font-normal sm:inline-flex",
          ui.searchesRecords && "lg:w-80"
        )}
        onClick={() => {
          ui.openPalette();
        }}
      >
        <SearchIcon aria-hidden="true" />
        <span className="flex-1 truncate text-start">{label}…</span>
        <Keycaps steps={formatKeycaps(ui.paletteSteps, ui.platform)} />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-8 sm:hidden"
        aria-label={label}
        onClick={() => {
          ui.openPalette();
        }}
      >
        <SearchIcon aria-hidden="true" />
      </Button>
    </>
  );
}

/**
 * The `command` module's shell extension. An app spreads a bare `commandExtension()` call
 * into its `shellExtensions` list; the app descriptor's `<app>.shellExtensions` row adds
 * it.
 */
export function commandExtension(): ShellExtension {
  return { id: "command", Provider: CommandProvider, header: CommandTrigger };
}
