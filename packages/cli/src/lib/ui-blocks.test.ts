import { describe, expect, it } from "vitest";
import { filesOnPages, uiBlockFiles, uiBlocksPrefix } from "./ui-blocks.js";

// The `@ui/blocks/` target prefix is the whole signal that a module ships UI a human has
// to place. It is checked against the *resolved* target, so the project's own alias map
// decides where that folder is.

describe("the ui blocks prefix", () => {
  it("resolves the blocks folder through the project's @ui alias", () => {
    expect(uiBlocksPrefix({ "@ui": "packages/design/src" })).toBe(
      "packages/design/src/blocks/"
    );
  });

  it("falls back to the base layout when the project registers no @ui alias", () => {
    expect(uiBlocksPrefix({ "@web": "apps/web/src" })).toBe(
      "packages/ui/src/blocks/"
    );
  });
});

describe("picking the ui blocks out of a plan", () => {
  const aliases = { "@ui": "packages/ui/src", "@web": "apps/web/src" };

  it("keeps only the files that land in the blocks folder", () => {
    const files = [
      { target: "packages/ui/src/blocks/waitlist.tsx" },
      { target: "packages/ui/src/types/waitlist-env.d.ts" },
      { target: "apps/web/src/pages/index.astro" },
    ];

    expect(uiBlockFiles(files, aliases)).toStrictEqual([
      { target: "packages/ui/src/blocks/waitlist.tsx" },
    ]);
  });

  it("does not match a sibling folder that merely starts the same way", () => {
    const files = [{ target: "packages/ui/src/blocks-legacy/waitlist.tsx" }];

    expect(uiBlockFiles(files, aliases)).toStrictEqual([]);
  });

  it("carries the caller's own file shape through", () => {
    const files = [
      { target: "packages/ui/src/blocks/waitlist.tsx", module: "waitlist" },
    ];

    expect(uiBlockFiles(files, aliases)[0]?.module).toBe("waitlist");
  });
});

describe("the files a page reaches", () => {
  const aliases = { "@app": "apps/app/src", "@ui": "packages/ui/src" };
  const block = (name: string) => `packages/ui/src/blocks/${name}.tsx`;

  it("follows aliases, relative imports and dynamic imports from a route", () => {
    const reached = filesOnPages(
      new Map([
        ["apps/app/src/routes/sign-in.tsx", 'import { X } from "@app/lib/x";'],
        [
          "apps/app/src/lib/x.ts",
          'const a = import("@repo/ui/blocks/auth/a");',
        ],
        [block("auth/a"), 'import { B } from "./b";'],
        [block("auth/b"), ""],
        [block("unused"), ""],
      ]),
      aliases
    );

    expect(reached).toContain(block("auth/a"));
    expect(reached).toContain(block("auth/b"));
    expect(reached).not.toContain(block("unused"));
  });

  it("does not count an island on no page, a test, or a type import", () => {
    const reached = filesOnPages(
      new Map([
        ["apps/web/src/components/Form.tsx", 'import "@repo/ui/blocks/form";'],
        ["apps/app/src/routes/a.test.tsx", 'import "@repo/ui/blocks/tested";'],
        [
          "apps/app/src/routes/b.tsx",
          'import type { Props } from "@repo/ui/blocks/typed";',
        ],
        [block("form"), ""],
        [block("tested"), ""],
        [block("typed"), ""],
      ]),
      aliases
    );

    expect([...reached]).toStrictEqual(["apps/app/src/routes/b.tsx"]);
  });

  it("starts only from the pages the caller names", () => {
    const files = new Map([
      ["apps/app/src/routes/phone.tsx", 'import "@repo/ui/blocks/phone";'],
      [block("phone"), ""],
    ]);

    expect(filesOnPages(files, aliases)).toContain(block("phone"));
    expect(filesOnPages(files, aliases, () => false).size).toBe(0);
  });
});
