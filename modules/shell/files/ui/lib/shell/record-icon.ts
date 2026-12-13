// It is a .ts file with no imports so the tool repo can unit-test it under `node --test`
// with no React and no icon set.

/** A nav row as the record search reads it, for the icon of a result. */
export interface IconRow<Icon> {
  readonly to: string;
  readonly icon: Icon;
}

/**
 * A record result's icon: the icon of the row whose path holds the result's path, the
 * longest one when several do. `/shop/orders/abc` takes the Orders row's icon. The `/` row
 * holds every path, so it never counts.
 */
export function recordIcon<Icon>(
  to: string,
  rows: readonly IconRow<Icon>[]
): Icon | undefined {
  const path = to.split(/[?#]/u)[0] ?? to;
  let found: IconRow<Icon> | undefined;
  for (const row of rows) {
    const holds =
      row.to !== "/" && (path === row.to || path.startsWith(`${row.to}/`));
    if (holds && (found === undefined || row.to.length > found.to.length)) {
      found = row;
    }
  }
  return found?.icon;
}
