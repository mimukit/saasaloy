import { readFile, readlink, realpath } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { assertNoSymlinkPath } from "./fs-utils.js";
import { findRepoRoot } from "./gitignore.js";

// A linked worktree has no `packages/env/.env` of its own: the base template's worktree
// setup links it to the main checkout's file, so one file serves every checkout.
// `saasaloy env` has to follow that one link and no other. Read from git's own files and
// not from a child process, because `env` promises to start none (see gitignore.ts).

async function readOrUndefined(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, "utf-8");
  } catch {
    return undefined;
  }
}

/** True when both paths name one place on disk, or are equal when either is missing. */
async function samePath(a: string, b: string): Promise<boolean> {
  try {
    return (await realpath(a)) === (await realpath(b));
  } catch {
    return resolve(a) === resolve(b);
  }
}

/**
 * The main checkout's folder for the project at `root`, or undefined when `root` is not in
 * a linked worktree. `.git` in a linked worktree is a file that names the worktree's admin
 * folder, `<main>/.git/worktrees/<name>`, and that folder's `gitdir` file names the `.git`
 * file back. Both directions must agree, so a stray `.git` file points nowhere.
 */
export async function mainCheckoutOf(
  root: string
): Promise<string | undefined> {
  const repoRoot = await findRepoRoot(root);
  if (repoRoot === undefined) {
    return undefined;
  }
  const dotGit = join(repoRoot, ".git");
  const admin = /^gitdir:\s*(.+?)\s*$/m.exec(
    (await readOrUndefined(dotGit)) ?? ""
  )?.[1];
  if (admin === undefined) {
    return undefined;
  }
  const adminDir = resolve(repoRoot, admin);
  const back = (await readOrUndefined(join(adminDir, "gitdir")))?.trim();
  const common = (await readOrUndefined(join(adminDir, "commondir")))?.trim();
  if (!back || !common || !(await samePath(resolve(adminDir, back), dotGit))) {
    return undefined;
  }
  const commonDir = resolve(adminDir, common);
  // A bare repository has no main checkout.
  if (basename(commonDir) !== ".git") {
    return undefined;
  }
  return join(dirname(commonDir), relative(repoRoot, resolve(root)));
}

/**
 * The project folder whose copy of `rel` a read or write of `<root>/<rel>` may touch.
 *
 * It is `root`, unless `rel` is a symlink in a linked worktree to the same path of the main
 * checkout. Then it is the main checkout. Every other symlink, on any component of either
 * path, is refused as `assertNoSymlinkPath` refuses it.
 */
export async function ownerOfFile(root: string, rel: string): Promise<string> {
  const abs = join(resolve(root), rel);
  await assertNoSymlinkPath(root, dirname(abs));
  let link: string;
  try {
    link = await readlink(abs);
  } catch {
    return root; // a real file, or not on disk yet
  }
  const main = await mainCheckoutOf(root);
  const target = resolve(dirname(abs), link);
  if (
    main !== undefined &&
    basename(target) === basename(rel) &&
    (await samePath(dirname(target), dirname(join(main, rel))))
  ) {
    await assertNoSymlinkPath(main, join(main, rel));
    return main;
  }
  await assertNoSymlinkPath(root, abs);
  return root;
}
