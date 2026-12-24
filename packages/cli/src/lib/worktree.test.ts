import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mainCheckoutOf, ownerOfFile } from "./worktree.js";

// A real `git worktree add`, because the code reads the files git writes.

const REL = "packages/env/.env";

let dir: string;
let main: string;
let tree: string;

function git(cwd: string, ...args: string[]): void {
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args],
    { cwd, stdio: "ignore" }
  );
}

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "saasaloy-worktree-")));
  main = join(dir, "main");
  tree = join(dir, "tree");
  await mkdir(join(main, "packages/env"), { recursive: true });
  await writeFile(join(main, "packages/env/.env.example"), "A=\n");
  git(main, "init", "--initial-branch=main");
  git(main, "add", "-A");
  git(main, "commit", "-m", "init");
  git(main, "worktree", "add", "-b", "feature", tree);
});

afterEach(async () => {
  await rm(dir, { force: true, recursive: true });
});

describe(mainCheckoutOf, () => {
  it("names the main checkout from a linked worktree, and nothing from the main one", async () => {
    await expect(mainCheckoutOf(tree)).resolves.toBe(main);
    await expect(mainCheckoutOf(main)).resolves.toBeUndefined();
  });

  it("keeps the project's folder when it sits below the repository root", async () => {
    await expect(mainCheckoutOf(join(tree, "packages"))).resolves.toBe(
      join(main, "packages")
    );
  });

  it("ignores a .git file whose admin folder does not name it back", async () => {
    const stray = join(dir, "stray");
    await mkdir(stray);
    await writeFile(
      join(stray, ".git"),
      `gitdir: ${join(main, ".git/worktrees/tree")}\n`
    );

    await expect(mainCheckoutOf(stray)).resolves.toBeUndefined();
  });
});

describe(ownerOfFile, () => {
  it("follows the link the worktree setup makes, before and after the file exists", async () => {
    await symlink(join(main, REL), join(tree, REL));

    await expect(ownerOfFile(tree, REL)).resolves.toBe(main);

    await writeFile(join(main, REL), "A=1\n");

    await expect(ownerOfFile(tree, REL)).resolves.toBe(main);
  });

  it("answers the project itself for a real file and for no file", async () => {
    await expect(ownerOfFile(tree, REL)).resolves.toBe(tree);

    await writeFile(join(tree, REL), "A=1\n");

    await expect(ownerOfFile(tree, REL)).resolves.toBe(tree);
  });

  it("refuses a link to any other file, another file of the main checkout included", async () => {
    await writeFile(join(dir, ".env"), "A=1\n");
    await symlink(join(dir, ".env"), join(tree, REL));

    await expect(ownerOfFile(tree, REL)).rejects.toThrow(/is a symlink/);

    await rm(join(tree, REL));
    await symlink(join(main, "packages/env/.env.example"), join(tree, REL));

    await expect(ownerOfFile(tree, REL)).rejects.toThrow(/is a symlink/);
  });

  it("refuses a chain: the main checkout's file may not be a link itself", async () => {
    await writeFile(join(dir, "elsewhere"), "A=1\n");
    await symlink(join(dir, "elsewhere"), join(main, REL));
    await symlink(join(main, REL), join(tree, REL));

    await expect(ownerOfFile(tree, REL)).rejects.toThrow(/is a symlink/);
  });
});
