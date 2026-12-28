// Guards the mobile design contract (`modules/mobile/files/DESIGN.md`): the mobile app takes
// every colour from the tokens in `brand.css`, which the web app shares, so a change there
// reaches both apps. A colour literal or a Tailwind palette class skips the tokens, and it
// does not follow dark mode either. ALLOWED names each palette class the contract permits.
//
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { withoutComments } from "./source-imports.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SOURCE = join(ROOT, "modules/mobile/files/src");
const CODE = /\.(?:ts|tsx)$/;
const LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab)\(/;
const PALETTE =
  /(?<![\w-])(?:[a-z-]+:)*(?:bg|text|border|ring|fill|stroke|shadow|outline|divide|decoration|placeholder|from|via|to)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)(?:-\d{2,3})?(?:\/\d+)?(?![\w-])/g;

/** Palette classes the contract permits, with the reason. */
const ALLOWED: Readonly<Record<string, string>> = {
  "shadow-black/5":
    "the faint shadow the React Native Reusables components ship, which DESIGN.md names",
};

function codeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return codeFiles(path);
    }
    return CODE.test(entry.name) && !entry.name.includes(".vitest.")
      ? [path]
      : [];
  });
}

/** `path:line` for each colour literal or palette class outside a comment. */
function problems(path: string, text: string): string[] {
  return withoutComments(text)
    .split("\n")
    .flatMap((line, index) => {
      const found = [
        ...(LITERAL.test(line) ? ["a colour literal"] : []),
        ...[...line.matchAll(PALETTE)]
          .map((match) => match[0].split(":").at(-1) ?? match[0])
          .filter((name) => !(name in ALLOWED))
          .map((name) => `the palette class "${name}"`),
      ];
      return found.map(
        (what) =>
          `${path}:${index + 1}: ${what}; use a semantic token class such as bg-primary or text-muted-foreground (DESIGN.md, Colors)`
      );
    });
}

describe("problems", () => {
  it("finds a literal and a palette class, and passes a token class", () => {
    assert.equal(problems("a.tsx", 'const c = "#171717";').length, 1);
    assert.equal(problems("a.tsx", 'className="bg-blue-600"').length, 1);
    assert.equal(problems("a.tsx", 'className="dark:text-white"').length, 1);
    assert.equal(
      problems("a.tsx", 'className="bg-primary text-muted-foreground"').length,
      0
    );
    assert.equal(problems("a.tsx", 'className="shadow-black/5"').length, 0);
    assert.equal(problems("a.tsx", "// never #fff").length, 0);
  });
});

describe("the mobile app's source", () => {
  const files = codeFiles(SOURCE);

  it("holds the components the contract covers", () => {
    const paths = files.map((file) => relative(ROOT, file));
    assert.ok(
      paths.includes("modules/mobile/files/src/components/ui/button.tsx")
    );
  });

  it("takes every colour from a token", () => {
    const found = files.flatMap((file) =>
      problems(relative(ROOT, file), readFileSync(file, "utf-8"))
    );
    assert.deepEqual(found, []);
  });
});

// Two traps of react-native-css that no type check and no render in a browser shows.
describe("the mobile app's layout", () => {
  // `.dark` sets variables and is a named container. The library wraps a view in one provider
  // for each, only while a class asks for it, so a class that comes and goes mounts everything
  // under the root again. It also turns a container `View` into a button, and then no WebView
  // under it scrolls. `Root` drops the press handlers.
  it("keeps one root in light and dark mode, and never as a plain View", () => {
    const layout = readFileSync(join(SOURCE, "app/_layout.tsx"), "utf-8");

    assert.match(
      layout,
      /const ROOT_CLASS =\s*"will-change-variable will-change-container [^"]*";/
    );
    assert.match(
      layout,
      /<Root className=\{scheme === "dark" \? `dark \$\{ROOT_CLASS\}` : ROOT_CLASS\}>/
    );
    assert.match(layout, /const Root = styled\(RootView,/);
  });

  // The `height` behaviour sets `flex: 0`. The class `flex-1` compiles to `flexGrow` and
  // `flexBasis`, which win, so the keyboard covers the field.
  it("moves content above the keyboard with padding", () => {
    const webview = join(ROOT, "modules/mobile-webview/files/mobile");
    const files = [...codeFiles(SOURCE), ...codeFiles(webview)].filter((path) =>
      readFileSync(path, "utf-8").includes("<KeyboardAvoidingView")
    );

    assert.ok(files.length >= 3);
    for (const path of files) {
      assert.match(
        readFileSync(path, "utf-8"),
        /behavior="padding"/,
        relative(ROOT, path)
      );
    }
  });
});
