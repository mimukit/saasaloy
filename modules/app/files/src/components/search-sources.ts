import { appSearchSources } from "./search-sources.generated";

// The record lists the command palette searches. app-shell.tsx hands this list to the
// palette, which asks every entry at once, 200 ms after the last key, for a query of two
// or more characters, and shows each entry's results under its label above the commands.
//
// An entry is `{ id, label, path }`. `path` is an api path, joined to the api origin, that
// answers `GET <path>?q=<text>&limit=5` behind the signed-in user's session with
// `{ results: [{ id, title, subtitle?, to }] }`, filtered to that user's own records. `to`
// is the app path that opens the record. A source that fails drops its own group and
// shows no error.
//
// A module adds its entry as a row of the generated table, so the seed ships the list
// empty and needs no edit. No shipped module adds one: with no entry, the palette searches
// commands only and its trigger reads "Search commands…".

/** One record list the palette searches. */
export interface SearchSource {
  /** Unique in the list, for example `users`. */
  readonly id: string;
  /** The palette group's label, for example "Users". */
  readonly label: string;
  /** The api path, from the api origin, that answers the search. */
  readonly path: string;
}

// The entries of the installed modules come from `./search-sources.generated.ts`, which the
// CLI writes on every run. An entry of your own goes after the spread.
export const SEARCH_SOURCES: readonly SearchSource[] = [...appSearchSources];
