import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import cliPackage from "../../package.json" with { type: "json" };
import { hashContent, pathExists } from "./fs-utils.js";
import { BASE_DECLARATION, copyTemplate, templateVars } from "./scaffold.js";
import {
  TESTING_BLOCK_END,
  TESTING_BLOCK_START,
  TESTING_BLOCKS,
} from "./testing.js";

describe("init template variables", () => {
  it("includes the CLI package version", () => {
    expect(templateVars("demo-app")).toStrictEqual({
      PROJECT_NAME: "demo-app",
      // Read from the package rather than pinned, so a release bump does not fail this.
      CLI_VERSION: cliPackage.version,
    });
  });
});

// `copyTemplate` writes the whole base into someone's empty directory, and until #47 the
// only thing tested about it was the variable map. Both conventions it applies — the
// `_name` → `.name` rename and `{{VAR}}` substitution — are silent when they go wrong.
describe("copyTemplate — the two conventions it applies", () => {
  let src: string;
  let dest: string;

  beforeEach(async () => {
    src = await mkdtemp(join(tmpdir(), "saasaloy-tpl-src-"));
    dest = join(await mkdtemp(join(tmpdir(), "saasaloy-tpl-dest-")), "out");
  });

  afterEach(async () => {
    await rm(src, { recursive: true, force: true });
    await rm(dirname(dest), { recursive: true, force: true });
  });

  async function write(path: string, content: string): Promise<void> {
    const file = join(src, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content, "utf-8");
  }

  it("creates the destination directory when it does not exist", async () => {
    await write("a.txt", "a\n");

    await copyTemplate(src, dest, {});

    await expect(readFile(join(dest, "a.txt"), "utf-8")).resolves.toBe("a\n");
  });

  it("substitutes every {{VAR}} token from the map", async () => {
    await write("package.json", '{ "name": "{{PROJECT_NAME}}" }');

    await copyTemplate(src, dest, { PROJECT_NAME: "my-app" });

    await expect(readFile(join(dest, "package.json"), "utf-8")).resolves.toBe(
      '{ "name": "my-app" }'
    );
  });

  it("substitutes the same token everywhere it appears", async () => {
    await write("readme.md", "{{PROJECT_NAME}} — run {{PROJECT_NAME}} dev");

    await copyTemplate(src, dest, { PROJECT_NAME: "my-app" });

    await expect(readFile(join(dest, "readme.md"), "utf-8")).resolves.toBe(
      "my-app — run my-app dev"
    );
  });

  it("leaves a token the map has no value for exactly as it was", async () => {
    await write("a.txt", "{{PROJECT_NAME}} {{UNKNOWN}}");

    await copyTemplate(src, dest, { PROJECT_NAME: "my-app" });

    await expect(readFile(join(dest, "a.txt"), "utf-8")).resolves.toBe(
      "my-app {{UNKNOWN}}"
    );
  });

  it("renames a leading underscore back into a dot", async () => {
    // npm refuses to publish a literal .gitignore inside a package, so the template
    // stores it de-dotted and the copy puts the dot back.
    await write("_gitignore", "node_modules\n");

    await copyTemplate(src, dest, {});

    await expect(readFile(join(dest, ".gitignore"), "utf-8")).resolves.toBe(
      "node_modules\n"
    );
  });

  it("renames a de-dotted directory too", async () => {
    await write("_husky/pre-commit", "pnpm lint\n");

    await copyTemplate(src, dest, {});

    await expect(
      readFile(join(dest, ".husky", "pre-commit"), "utf-8")
    ).resolves.toBe("pnpm lint\n");
  });

  it("copies nested directories to the same depth", async () => {
    await write(
      "apps/web/src/index.ts",
      "export const x = {{PROJECT_NAME}};\n"
    );

    await copyTemplate(src, dest, { PROJECT_NAME: "1" });

    await expect(
      readFile(join(dest, "apps", "web", "src", "index.ts"), "utf-8")
    ).resolves.toBe("export const x = 1;\n");
  });

  it("returns every file it wrote", async () => {
    await write("a.txt", "a");
    await write("nested/b.txt", "b");

    const written = await copyTemplate(src, dest, {});

    expect(written.map((file) => file.path).toSorted()).toStrictEqual([
      join(dest, "a.txt"),
      join(dest, "nested", "b.txt"),
    ]);
  });

  it("returns each file's rendered target, its source name and the hash of the rendered bytes (#120)", async () => {
    await write("_gitignore", "dist\n");
    await write("nested/b.txt", "hi {{PROJECT_NAME}}\n");

    const written = await copyTemplate(src, dest, { PROJECT_NAME: "app" });

    expect(
      written
        .map(({ from, target, hash }) => ({ from, target, hash }))
        .toSorted((a, b) => a.target.localeCompare(b.target))
    ).toStrictEqual([
      { from: "_gitignore", target: ".gitignore", hash: hashContent("dist\n") },
      {
        from: "nested/b.txt",
        target: "nested/b.txt",
        hash: hashContent("hi app\n"),
      },
    ]);
  });

  it("skips the base declaration by exact name, before the underscore rename (#120)", async () => {
    await write(BASE_DECLARATION, JSON.stringify({ seedFiles: [] }));
    await write("a.txt", "a\n");

    const written = await copyTemplate(src, dest, {});

    expect(written.map((file) => file.target)).toStrictEqual(["a.txt"]);
    await expect(
      pathExists(join(dest, `.${BASE_DECLARATION.slice(1)}`))
    ).resolves.toBeFalsy();
  });

  it("keeps the source names when asked, so a render can be diffed against the template (#120)", async () => {
    await write("_gitignore", "dist\n");

    const written = await copyTemplate(src, dest, {}, { keepNames: true });

    expect(written.map((file) => file.path)).toStrictEqual([
      join(dest, "_gitignore"),
    ]);
    expect(written[0]?.target).toBe(".gitignore");
  });

  // #242: the root AGENTS.md carries a marked block the render fills for the project's
  // mode, so `init --testing=tdd` writes the tdd text and `update` never puts `off` back.
  const block = (text: string): string =>
    `# {{PROJECT_NAME}}\n\n${TESTING_BLOCK_START}\n${text}\n${TESTING_BLOCK_END}\n`;

  it("fills the root AGENTS.md block for the testing mode, hashing the filled bytes (#242)", async () => {
    await write("AGENTS.md", block("placeholder"));

    const written = await copyTemplate(
      src,
      dest,
      { PROJECT_NAME: "app" },
      { testingMode: "tdd" }
    );

    const expected = `# app\n\n${TESTING_BLOCK_START}\n${TESTING_BLOCKS.tdd}\n${TESTING_BLOCK_END}\n`;

    await expect(readFile(join(dest, "AGENTS.md"), "utf-8")).resolves.toBe(
      expected
    );
    expect(written[0]?.hash).toBe(hashContent(expected));
  });

  it("leaves a nested AGENTS.md block as authored (#242)", async () => {
    await write("apps/web/AGENTS.md", block("placeholder"));

    await copyTemplate(src, dest, {}, { testingMode: "tdd" });

    await expect(
      readFile(join(dest, "apps", "web", "AGENTS.md"), "utf-8")
    ).resolves.toContain("placeholder");
  });

  it("leaves the block as authored when no mode is given (#242)", async () => {
    await write("AGENTS.md", block("placeholder"));

    await copyTemplate(src, dest, {});

    await expect(readFile(join(dest, "AGENTS.md"), "utf-8")).resolves.toContain(
      "placeholder"
    );
  });

  it("overwrites a file already at the destination", async () => {
    await write("a.txt", "new\n");
    await mkdir(dest, { recursive: true });
    await writeFile(join(dest, "a.txt"), "old\n", "utf-8");

    await copyTemplate(src, dest, {});

    await expect(readFile(join(dest, "a.txt"), "utf-8")).resolves.toBe("new\n");
  });
});
