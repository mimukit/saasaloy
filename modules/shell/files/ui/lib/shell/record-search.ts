import type { LucideIcon } from "lucide-react";
import { createContext, useContext } from "react";
import type { Context } from "react";

// The record search contract between an app and the `command` module's palette. The app
// knows its api origin, its session cookie, its router and its search sources; the palette
// knows none of them. The app provides `RecordSearchContext` around its shell, and the
// palette reads it. With no provider, or with no source, the palette searches commands only.
//
// This file holds no state and no IO, and it imports nothing beyond React.

/**
 * One record list the palette searches. `path` is an api path, from the api origin, that
 * answers `GET <path>?q=<text>&limit=<n>` with `{ results: RecordResult[] }`.
 */
export interface RecordSearchSource {
  /** Unique within the app's list, for example `users`. */
  readonly id: string;
  /** The palette group's label, for example "Users". */
  readonly label: string;
  readonly path: string;
}

/** One record a search source answers. `to` is the app path that opens it. */
export interface RecordResult {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly to: string;
}

/** What an app hands the palette so it can search records and open one. */
export interface RecordSearch {
  readonly sources: readonly RecordSearchSource[];
  /** One GET of an api path, with the app's origin, cookie and headers. */
  request: (path: string, signal: AbortSignal) => Promise<Response>;
  /** Opens a result's `to`, which may carry a search string. */
  open: (to: string) => void;
  /** The icon a result row shows, such as the icon of the nav row that holds `to`. */
  iconFor?: (to: string) => LucideIcon | undefined;
}

export const RecordSearchContext: Context<RecordSearch | null> =
  createContext<RecordSearch | null>(null);

/** The app's record search, or `null` when the app provides none. */
export function useRecordSearch(): RecordSearch | null {
  return useContext(RecordSearchContext);
}
