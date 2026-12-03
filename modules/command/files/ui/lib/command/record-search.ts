import type {
  RecordResult,
  RecordSearchSource,
} from "@repo/ui/lib/shell/record-search";

// The pure half of the palette's record search: when to ask, what to ask each source, how
// to read an answer, and how one source's failure stays its own. It imports no React, so
// `node --test` loads it as is; the type import above is erased.

/** The pause after the last key before the palette asks the sources, in milliseconds. */
export const RECORD_SEARCH_DELAY_MS = 200;

/** The shortest query the palette sends. A shorter one matches too much to be useful. */
export const RECORD_SEARCH_MIN_LENGTH = 2;

/** The longest query a search endpoint accepts; a longer one answers 400. */
export const RECORD_SEARCH_MAX_LENGTH = 100;

/** The most results the palette asks each source for and shows. */
export const RECORD_SEARCH_LIMIT = 5;

/** One source's results, under its label. */
export interface RecordGroup {
  readonly source: RecordSearchSource;
  readonly results: readonly RecordResult[];
}

/** What one search of every source found. */
export interface RecordSearchOutcome {
  /** The trimmed query the sources answered. */
  readonly query: string;
  /** The sources with one or more results, in the sources' order. */
  readonly groups: readonly RecordGroup[];
  /** True when every source answered and none found a record. */
  readonly noMatch: boolean;
}

/**
 * The query the palette sends for `text`, or `null` when it sends none: shorter than the
 * minimum, or longer than the endpoints accept, so every source would answer 400.
 */
export function recordQuery(text: string): string | null {
  const query = text.trim();
  if (
    query.length < RECORD_SEARCH_MIN_LENGTH ||
    query.length > RECORD_SEARCH_MAX_LENGTH
  ) {
    return null;
  }
  return query;
}

/** The api path of one source's search: `<path>?q=<query>&limit=<limit>`. */
export function sourceUrl(
  path: string,
  query: string,
  limit: number = RECORD_SEARCH_LIMIT
): string {
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  return `${path}${path.includes("?") ? "&" : "?"}${params.toString()}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * The results of one answer, at most `limit` of them. Throws on any body that is not
 * `{ results: [{ id, title, subtitle?, to }] }`. A `to` must be a path of this app, so a
 * bad answer can never send the person to another origin.
 */
export function parseResults(
  body: unknown,
  limit: number = RECORD_SEARCH_LIMIT
): RecordResult[] {
  if (!isRecord(body) || !Array.isArray(body.results)) {
    throw new TypeError("A search answer has no `results` array.");
  }
  return body.results.slice(0, limit).map((row: unknown) => {
    if (
      !isRecord(row) ||
      typeof row.id !== "string" ||
      typeof row.title !== "string" ||
      typeof row.to !== "string" ||
      !row.to.startsWith("/") ||
      row.to.startsWith("//") ||
      (row.subtitle !== undefined &&
        row.subtitle !== null &&
        typeof row.subtitle !== "string")
    ) {
      throw new TypeError(
        "A search result is not { id, title, subtitle?, to }."
      );
    }
    return typeof row.subtitle === "string" && row.subtitle !== ""
      ? { id: row.id, title: row.title, subtitle: row.subtitle, to: row.to }
      : { id: row.id, title: row.title, to: row.to };
  });
}

async function searchOne(
  source: RecordSearchSource,
  query: string,
  request: (path: string, signal: AbortSignal) => Promise<Response>,
  signal: AbortSignal
): Promise<RecordResult[]> {
  const response = await request(sourceUrl(source.path, query), signal);
  if (!response.ok) {
    throw new Error(
      `The search at ${source.path} answered ${response.status}.`
    );
  }
  return parseResults(await response.json());
}

/**
 * Ask every source at once and wait for all of them. A source that fails (a network
 * error, a status other than 2xx, a body of the wrong shape) leaves only its own group out
 * and shows no error, the way a failed nav count keeps its badge quiet.
 */
export async function searchRecords(
  sources: readonly RecordSearchSource[],
  query: string,
  request: (path: string, signal: AbortSignal) => Promise<Response>,
  signal: AbortSignal
): Promise<RecordSearchOutcome> {
  const answers = await Promise.allSettled(
    sources.map(
      async (source) => await searchOne(source, query, request, signal)
    )
  );
  const groups: RecordGroup[] = [];
  let failed = false;
  for (const [index, answer] of answers.entries()) {
    const source = sources[index];
    if (answer.status === "rejected" || source === undefined) {
      failed = true;
    } else if (answer.value.length > 0) {
      groups.push({ source, results: answer.value });
    }
  }
  return {
    query,
    groups,
    noMatch: sources.length > 0 && !failed && groups.length === 0,
  };
}

/** Runs `run` after `ms` and returns the call that stops it; a test hands in its own. */
export type Timer = (run: () => void, ms: number) => () => void;

const REAL_TIMER: Timer = (run, ms) => {
  const handle = setTimeout(run, ms);
  return () => {
    clearTimeout(handle);
  };
};

/**
 * Search the sources for `text` once `RECORD_SEARCH_DELAY_MS` passes with no newer call,
 * and hand the outcome to `onOutcome`. Returns the cancel, which stops the timer and aborts
 * the requests in flight; a cancelled search never calls `onOutcome`. A query too short or
 * too long, or no source at all, schedules nothing.
 */
export function scheduleRecordSearch({
  text,
  sources,
  request,
  onOutcome,
  timer = REAL_TIMER,
}: {
  text: string;
  sources: readonly RecordSearchSource[];
  request: (path: string, signal: AbortSignal) => Promise<Response>;
  onOutcome: (outcome: RecordSearchOutcome) => void;
  timer?: Timer;
}): () => void {
  const query = recordQuery(text);
  if (query === null || sources.length === 0) {
    return () => {
      // Nothing was scheduled, so there is nothing to cancel.
    };
  }
  const controller = new AbortController();
  const stop = timer(() => {
    void searchRecords(sources, query, request, controller.signal).then(
      (outcome) => {
        if (!controller.signal.aborted) {
          onOutcome(outcome);
        }
      }
    );
  }, RECORD_SEARCH_DELAY_MS);
  return () => {
    stop();
    controller.abort();
  };
}
