import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { DataTable } from "../../../../modules/shell/files/ui/blocks/shell/data-table";
import { EmptyState } from "../../../../modules/shell/files/ui/blocks/shell/empty-state";

const screen = vi.hoisted(() => ({ matches: false }));

vi.mock(import("@repo/ui/lib/shell/use-media-query"), () => ({
  useMediaQuery: () => screen.matches,
}));
// Not installed in this repo. A table with no rows needs an empty row model from it.
vi.mock(import("@tanstack/react-table"), () => ({
  createSortedRowModel: () => ({}),
  rowSortingFeature: {},
  sortFn_alphanumeric: undefined,
  sortFn_basic: undefined,
  sortFn_datetime: undefined,
  sortFn_text: undefined,
  tableFeatures: (features: object) => features,
  useTable: () => ({
    getColumn: () => {},
    getRowModel: () => ({ rows: [] }),
  }),
}));

const VOID_TAGS = new Set(["br", "hr", "img", "input"]);

/** The tags open around the first `needle` in `html`, outermost first. */
function ancestors(html: string, needle: string): string[] {
  const open: string[] = [];
  const before = html.slice(0, html.indexOf(needle));
  for (const [, tag = "", rest = ""] of before.matchAll(
    /<(\/?[a-z][a-z0-9]*)([^>]*)>/g
  )) {
    if (tag.startsWith("/")) {
      open.pop();
    } else if (!VOID_TAGS.has(tag) && !rest.endsWith("/")) {
      open.push(tag);
    }
  }
  return open;
}

describe("DataTable with no rows", () => {
  it.each([true, false])(
    "nests the empty state in no paragraph (desktop: %s)",
    (matches) => {
      screen.matches = matches;
      const html = renderToStaticMarkup(
        <DataTable
          caption="Users"
          columns={[{ header: "Name", id: "name", value: () => "" }]}
          emptyState={<EmptyState title="No users yet" />}
          rowId={() => ""}
          rows={[]}
        />
      );

      expect(html).toContain("No users yet");
      expect(ancestors(html, "No users yet")).not.toContain("p");
    }
  );
});
