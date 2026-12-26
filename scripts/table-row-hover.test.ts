// A caller turns the shell `TableRow` hover fill off, or replaces it, with a plain `hover:bg-*`
// class. tailwind-merge drops the component's own fill only when both classes carry the same
// variants, so a fill behind an extra variant stays in the list and wins on source order. The
// header row, the group header rows and the empty state of `DataTable` all took the hover fill
// that way. This test merges the real class strings and compiles them with Tailwind.
//
// It lives here, not beside the component, because a module payload has no installed
// `tailwindcss` or `tailwind-merge` in this repo. `apps/web` has both.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { sourceFiles } from "./source-imports.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TABLE = join(ROOT, "modules/shell/files/ui/components/shell/table.tsx");

const web = createRequire(join(ROOT, "apps/web/package.json"));
const { twMerge } = web("tailwind-merge") as {
  twMerge: (...classes: string[]) => string;
};
const { compile } = web("tailwindcss") as {
  compile: (
    css: string
  ) => Promise<{ build: (candidates: string[]) => string }>;
};

/** The class string `TableRow` puts before the caller's `className`. */
function rowClasses(): string {
  const source = readFileSync(TABLE, "utf-8");
  const body = source.slice(source.indexOf("export function TableRow("));
  const classes = /cn\(\s*(?:\/\/.*\s*)*"([^"]+)"/.exec(body)?.[1];
  assert.ok(classes, "TableRow has no class string");
  return classes;
}

const isHoverFill = (name: string): boolean => /(?:^|:)hover:bg-/.test(name);

/** The hover fills that can apply outside a card table. */
const plainFills = (classes: string): string[] =>
  classes
    .split(" ")
    .filter(
      (name) => isHoverFill(name) && !name.startsWith("in-data-[variant=card]:")
    );

const overrides = sourceFiles(join(ROOT, "modules"))
  .filter((file) => file.endsWith(".tsx"))
  .flatMap((file) =>
    [
      ...readFileSync(file, "utf-8").matchAll(
        /<TableRow\s+className="([^"]*hover:bg-[^"]*)"/g
      ),
    ].map((match) => match[1] ?? "")
  );

describe("the shell TableRow hover fill", () => {
  it("gives way to every hover fill a shipped table passes", () => {
    // The header row, the empty state and the group header of DataTable.
    assert.ok(overrides.length >= 3, "found no TableRow hover override");
    for (const override of overrides) {
      assert.deepEqual(
        plainFills(twMerge(rowClasses(), override)),
        plainFills(override)
      );
    }
  });

  it("stays on a row that passes no fill of its own", () => {
    assert.equal(
      plainFills(twMerge(rowClasses(), "border-border cursor-pointer")).length,
      1
    );
  });

  it("loses to the card reset and to the selected fill in the compiled CSS", async () => {
    const classes = rowClasses().split(" ");
    const compiler = await compile(
      "@theme { --color-accent: red; } @tailwind utilities;"
    );
    const css = compiler.build(classes);
    const position = (test: (name: string) => boolean): number => {
      const name = classes.find((candidate) => test(candidate));
      assert.ok(name, "TableRow lacks an expected class");
      const index = css.indexOf(`.${name.replaceAll(/[^\w-]/g, "\\$&")}:`);
      assert.notEqual(index, -1, `Tailwind emitted nothing for ${name}`);
      return index;
    };
    const fill = position((name) => name === "hover:bg-accent/50");

    // Equal specificity, so the later rule wins.
    assert.ok(
      fill <
        position(
          (name) => name === "in-data-[variant=card]:hover:bg-transparent"
        )
    );
    assert.ok(
      fill <
        position((name) => name.endsWith("data-[state=selected]:bg-accent"))
    );
  });
});
