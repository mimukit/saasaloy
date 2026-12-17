// A project raises every toast through `notify` from `@repo/ui/lib/notify` (plan 0141).
// Only `packages/ui/src/components/sonner.tsx` (the Toaster) and
// `packages/ui/src/lib/notify.ts` may import `sonner`, so a later swap of the toast library
// changes those two files and no call site. Base UI's toast and the shell's old
// `components/shell/toast` are gone, and nothing may import either again. The test reads
// what a project receives: the base template and the payload of every module, test files
// included.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { sourceFiles, sourceImports } from "./source-imports.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BASE = join(ROOT, "packages/cli/templates/base");

/** The two files that may load Sonner, relative to the base template. */
const SONNER_OWNERS = new Set([
  "packages/ui/src/components/sonner.tsx",
  "packages/ui/src/lib/notify.ts",
]);

const SONNER = /^sonner(?:\/.*)?$/;
const BASE_UI_TOAST = /^@base-ui\/react\/toast(?:\/.*)?$/;
const SHELL_TOAST = /(?:^|\/)components\/shell\/toast(?:\.tsx?)?$/;

/**
 * One problem per forbidden import in `text`, as `line: statement`. `mayImportSonner` is
 * true for the files in `SONNER_OWNERS`.
 */
function toastImports(text: string, mayImportSonner: boolean): string[] {
  return sourceImports(text)
    .filter(
      ({ specifier }) =>
        (!mayImportSonner && SONNER.test(specifier)) ||
        BASE_UI_TOAST.test(specifier) ||
        SHELL_TOAST.test(specifier)
    )
    .map((found) => found.where);
}

function shippedRoots(): string[] {
  const modules = join(ROOT, "modules");
  return [
    BASE,
    ...readdirSync(modules, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(modules, entry.name, "files")),
  ];
}

function ownsSonner(file: string): boolean {
  return file.startsWith(BASE) && SONNER_OWNERS.has(relative(BASE, file));
}

describe("the toast import checker", () => {
  it("rejects every form of a sonner import outside the owners, types included", () => {
    const problems = toastImports(
      [
        `import { toast } from "sonner";`,
        `import type { ToasterProps } from 'sonner';`,
        `export { toast } from "sonner";`,
        `import "sonner";`,
        `const { toast } = await import("sonner");`,
        `import { Toaster } from "@repo/ui/components/sonner";`,
        `import { notify } from "@repo/ui/lib/notify";`,
        `import { x } from "sonnet";`,
      ].join("\n"),
      false
    );
    assert.deepEqual(
      problems.map((problem) => problem.split(":")[0]),
      ["1", "2", "3", "4", "5"]
    );
  });

  it("lets an owner import sonner", () => {
    assert.deepEqual(toastImports(`import { toast } from "sonner";`, true), []);
  });

  it("rejects Base UI's toast and the shell toast, even in an owner", () => {
    const problems = toastImports(
      [
        `import { Toast } from "@base-ui/react/toast";`,
        `import { toastManager } from "@repo/ui/components/shell/toast";`,
        `import { ToastProvider } from "../components/shell/toast.tsx";`,
        `import { Tooltip } from "@base-ui/react/tooltip";`,
        `import { Button } from "@repo/ui/components/shell/button";`,
        `import { toaster } from "@repo/ui/components/shell/toaster";`,
      ].join("\n"),
      true
    );
    assert.deepEqual(
      problems.map((problem) => problem.split(":")[0]),
      ["1", "2", "3"]
    );
  });

  it("ignores a comment that names the package", () => {
    assert.deepEqual(
      toastImports(
        `// Never import { toast } from "sonner" here.\n/* import "@base-ui/react/toast" */`,
        false
      ),
      []
    );
  });
});

describe("what a project receives raises toasts through notify only", () => {
  const files = shippedRoots().flatMap(sourceFiles);

  it("finds both owners and a module call site", () => {
    for (const path of [
      "packages/cli/templates/base/packages/ui/src/components/sonner.tsx",
      "packages/cli/templates/base/packages/ui/src/lib/notify.ts",
      "modules/admin/files/src/routes/members.tsx",
    ]) {
      assert.ok(
        files.some((file) => file.endsWith(join(path))),
        `${path} was not scanned`
      );
    }
  });

  it("holds no sonner import outside the owners, and no Base UI or shell toast import", () => {
    const problems = files.flatMap((file) =>
      toastImports(readFileSync(file, "utf-8"), ownsSonner(file)).map(
        (problem) => `${relative(ROOT, file)}:${problem}`
      )
    );
    assert.deepEqual(problems, []);
  });
});
