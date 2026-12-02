// The rule that puts a live count on a nav row. An app fetches one number per
// NAV_COUNTS entry and hands them to ShellLayout keyed by the row's `to`; the sidebar runs
// its areas through `withLiveCounts` before it renders them.
//
// It is a .ts file with no imports so the tool repo can unit-test it under `node --test`
// with no React and no bundler.
//
// The rule, per row:
//
// - A live count that is a finite number replaces the row's static `count`.
// - A live count of 0 hides the badge. A queue with nothing waiting has nothing to say.
// - With no live count (no entry, still loading, or a first fetch that failed) the static
//   `count` stays, and a static 0 still renders, as NAV_AREAS documents.
//
// A fetch that fails after a success never reaches this rule as "no count": the app's
// fetch throws through `navCountFromBody`, and TanStack Query keeps the last number.

/** Live counts keyed by a nav row's `to`. A missing or `undefined` value is "not known". */
export type LiveCounts = Readonly<Record<string, number | undefined>>;

interface CountedItem {
  readonly to: string;
  readonly count?: number;
}

interface CountedArea {
  readonly groups: readonly {
    readonly items: readonly CountedItem[];
  }[];
}

/** The count a row shows: the live one when known, else its static one. */
export function liveCount(
  item: CountedItem,
  counts: LiveCounts
): number | undefined {
  const live = Object.hasOwn(counts, item.to) ? counts[item.to] : undefined;
  if (typeof live !== "number" || !Number.isFinite(live)) {
    return item.count;
  }
  return live === 0 ? undefined : live;
}

/** The areas with every item's `count` set by `liveCount`. The input is not changed. */
export function withLiveCounts<Area extends CountedArea>(
  areas: readonly Area[],
  counts: LiveCounts
): Area[] {
  return areas.map((area) => ({
    ...area,
    groups: area.groups.map((group) => ({
      ...group,
      items: group.items.map((item) => ({
        ...item,
        count: liveCount(item, counts),
      })),
    })),
  }));
}

/**
 * The count in a nav count response body, which must be `{ count: number }` with a
 * finite number. Anything else throws, so the app's query fails and keeps its last count
 * rather than showing a wrong one.
 */
export function navCountFromBody(body: unknown): number {
  const count =
    typeof body === "object" && body !== null && "count" in body
      ? body.count
      : undefined;
  if (typeof count !== "number" || !Number.isFinite(count)) {
    throw new TypeError("A nav count response is not { count: number }.");
  }
  return count;
}

/** A nav badge stops counting here. A larger count reads `99+`. */
export const NAV_COUNT_MAX = 99;

/**
 * The text a nav badge shows for a count: the count itself, or `99+` above NAV_COUNT_MAX,
 * so a badge keeps one width however far behind the reader is. The notification bell
 * caps at the same number, so the bell and its sidebar row always read alike.
 */
export function navCountLabel(count: number): string {
  return count > NAV_COUNT_MAX ? `${NAV_COUNT_MAX}+` : String(count);
}

/**
 * The words after the number on a dashboard chip, one per plural form: "order awaiting a
 * call" and "orders awaiting a call". A NAV_COUNTS entry that carries one shows a chip.
 */
export interface NavCountChip {
  readonly one: string;
  readonly other: string;
}

/**
 * A chip's text for a count: `3 orders awaiting a call`. `Intl.PluralRules` picks the
 * form, so a locale whose "one" covers more than 1 still reads right; a form other than
 * "one" takes `other`, because a chip carries only the two English forms.
 */
export function chipText(
  count: number,
  chip: NavCountChip,
  locale = "en"
): string {
  const form = new Intl.PluralRules(locale).select(count);
  return `${count.toLocaleString(locale)} ${form === "one" ? chip.one : chip.other}`;
}

/** One dashboard chip: the text and the nav row it opens. */
export interface DashboardChip {
  readonly to: string;
  readonly text: string;
}

/**
 * The dashboard chips, in NAV_COUNTS order: one per entry with a `chip` and a live count
 * above 0. An entry with no known count (loading, failed) shows no chip, so a chip never
 * shows a number the api has not just given.
 */
export function dashboardChips(
  sources: readonly { readonly to: string; readonly chip?: NavCountChip }[],
  counts: LiveCounts,
  locale = "en"
): DashboardChip[] {
  return sources.flatMap(({ to, chip }) => {
    const count = Object.hasOwn(counts, to) ? counts[to] : undefined;
    if (
      chip === undefined ||
      typeof count !== "number" ||
      !Number.isFinite(count) ||
      count <= 0
    ) {
      return [];
    }
    return [{ to, text: chipText(count, chip, locale) }];
  });
}
