// Every editable form field that ships into a project shows placeholder text: an example
// of the value (`you@example.com`, `Acme Inc.`), not a copy of the label. An agent that
// writes a form copies the nearest one, so one bare field in a module becomes the habit.
// This test reads the JSX of the base template and of every module payload and fails on a
// text field with no `placeholder` prop.
//
// The vendored primitives are skipped: `Input`, `PasswordInput` and the date picker forward
// the caller's props, so the caller owns the placeholder. A read-only, hidden or non-text
// field (checkbox, radio, file, submit) needs none.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { sourceFiles } from "./source-imports.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const FIELD =
  /<(Input|Textarea|PasswordInput|PasswordField|InputGroupInput|InputGroupTextarea|input|textarea)(?=[\s/>])/g;
const EXEMPT_PROP = /(?:^|\s)(?:readOnly|hidden)(?=[\s=/>]|$)/;
const EXEMPT_TYPE =
  /\btype=["'](?:hidden|checkbox|radio|file|submit|reset|button|color|range|image)["']/;
const PLACEHOLDER = /(?:^|\s)placeholder=/;

/** The primitive folders: the base `@repo/ui` components and every module's `ui/components`. */
const PRIMITIVES = [
  `${sep}packages${sep}ui${sep}src${sep}components${sep}`,
  `${sep}files${sep}ui${sep}components${sep}`,
];

/** Blank out comments, keeping line numbers, so a `<input>` in prose is not a field. */
function stripComments(text: string): string {
  return text
    .replaceAll(/\/\*[\s\S]*?\*\//g, (block) => block.replaceAll(/[^\n]/g, " "))
    .replaceAll(/(^|\s)\/\/.*$/gm, "$1");
}

/** The index of the `>` that closes the tag opened before `from`, outside any `{...}`. */
function tagEnd(text: string, from: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let index = from; index < text.length; index += 1) {
    const char = text[index];
    if (quote !== null) {
      if (char === quote) {
        quote = null;
      }
    } else if (char === '"' || char === "'" || char === "`") {
      quote = char;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
    } else if (char === ">" && depth === 0) {
      return index;
    }
  }
  return text.length;
}

/** One problem per text field with no placeholder, as `line: <Tag`. */
export function missingPlaceholders(source: string): string[] {
  const text = stripComments(source);
  const problems: string[] = [];
  for (const match of text.matchAll(FIELD)) {
    const start = match.index + match[0].length;
    const props = text.slice(start, tagEnd(text, start));
    if (
      PLACEHOLDER.test(props) ||
      EXEMPT_PROP.test(props) ||
      EXEMPT_TYPE.test(props)
    ) {
      continue;
    }
    const line = text.slice(0, match.index).split("\n").length;
    problems.push(`${line}: <${match[1]}`);
  }
  return problems;
}

function shippedFiles(): string[] {
  const modules = join(ROOT, "modules");
  const roots = [
    join(ROOT, "packages/cli/templates/base"),
    ...readdirSync(modules).map((name) => join(modules, name, "files")),
  ];
  return roots
    .flatMap((root) => sourceFiles(root))
    .filter((file) => /\.(?:tsx|jsx)$/.test(file))
    .filter((file) => !PRIMITIVES.some((folder) => file.includes(folder)));
}

describe("the placeholder checker", () => {
  it("accepts a field with a placeholder, wherever the prop sits", () => {
    assert.deepEqual(
      missingPlaceholders(
        [
          `<Input type="email" placeholder="you@example.com" />`,
          `<Input value={v} onChange={(event) => { set(event.target.value); }} placeholder="Tenant id" />`,
          `<Textarea\n  placeholder={copy.note}\n  value={note}\n/>`,
        ].join("\n")
      ),
      []
    );
  });

  it("accepts a read-only, hidden or non-text field", () => {
    assert.deepEqual(
      missingPlaceholders(
        [
          `<Input value={email} readOnly />`,
          `<input type="text" name="username" value={name} readOnly hidden />`,
          `<input type="checkbox" checked />`,
          `<input type="file" />`,
        ].join("\n")
      ),
      []
    );
  });

  it("ignores a field named in a comment", () => {
    assert.deepEqual(
      missingPlaceholders(
        `// not an <input>\n{/* the Checkbox is not an <input> */}\n/* <Input /> */`
      ),
      []
    );
  });

  it("rejects a text field with no placeholder", () => {
    assert.deepEqual(
      missingPlaceholders(
        [
          `<Input type="email" name="email" required />`,
          `<PasswordInput`,
          `  value={next}`,
          `  onChange={(event) => { setNext(event.target.value); }}`,
          `/>`,
          `<Input aria-label="placeholder" />`,
        ].join("\n")
      ),
      ["1: <Input", "2: <PasswordInput", "6: <Input"]
    );
  });
});

describe("the shipped forms", () => {
  it("give every editable text field a placeholder", () => {
    const problems = shippedFiles().flatMap((file) =>
      missingPlaceholders(readFileSync(file, "utf-8")).map(
        (where) => `${relative(ROOT, file)}:${where}`
      )
    );
    assert.deepEqual(problems, []);
  });
});
