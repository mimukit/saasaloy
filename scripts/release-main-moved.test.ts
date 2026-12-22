// Pins which moves of `main` the `release` job accepts after the preflight (ADR 0080). The
// pure half checks the path rule and the verdict. The git half builds a throwaway
// repository, so a wrong `git diff` or `merge-base` call fails here and not in a release.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";

import {
  checkMovedMain,
  isReleaseNeutral,
  movedMainVerdict,
} from "./release-main-moved.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);

describe("isReleaseNeutral", () => {
  it("accepts docs outside the wiki and the repo's own agent skills", () => {
    for (const path of [
      "docs/plans/0140-plan-x-2026-12-22.md",
      "docs/qa/0090-qa-x-2026-12-22.md",
      "docs/research/0030-research-agent-bench-x-2026-12-22.md",
      "docs/adr/0080-adr-x-2026-12-22.md",
      ".agents/skills/release/SKILL.md",
    ]) {
      assert.equal(isReleaseNeutral(path), true, path);
    }
  });

  it("refuses the wiki, the code, the modules and the root files", () => {
    for (const path of [
      "docs/wiki/modules.md",
      "docs/wiki/generated/adr.md",
      "packages/cli/src/index.ts",
      "modules/sms/registry-item.json",
      "apps/web/src/pages/index.astro",
      "scripts/release-preflight.ts",
      "llms.txt",
      "package.json",
      "pnpm-lock.yaml",
      ".github/workflows/release.yml",
      "docs",
      "docsx/a.md",
      "packages/cli/templates/base/_agents/skills/saasaloy-setup/SKILL.md",
    ]) {
      assert.equal(isReleaseNeutral(path), false, path);
    }
  });
});

describe("movedMainVerdict", () => {
  it("passes when main did not move", () => {
    const verdict = movedMainVerdict({
      checked: A,
      head: A,
      isAncestor: true,
      changed: [],
    });
    assert.equal(verdict.ok, true);
    assert.equal(verdict.ok && verdict.moved, false);
  });

  it("passes a fast-forward that changed only neutral paths", () => {
    const verdict = movedMainVerdict({
      checked: A,
      head: B,
      isAncestor: true,
      changed: ["docs/plans/p.md", "docs/qa/q.md"],
    });
    assert.equal(verdict.ok, true);
    assert.equal(verdict.ok && verdict.moved, true);
  });

  it("fails a move that is not a fast-forward", () => {
    const verdict = movedMainVerdict({
      checked: A,
      head: B,
      isAncestor: false,
      changed: [],
    });
    assert.equal(verdict.ok, false);
    assert.match(verdict.message, /not an ancestor/);
  });

  it("fails and names each shipped path", () => {
    const verdict = movedMainVerdict({
      checked: A,
      head: B,
      isAncestor: true,
      changed: ["docs/plans/p.md", "docs/wiki/modules.md", "modules/sms/x.ts"],
    });
    assert.equal(verdict.ok, false);
    assert.match(verdict.message, /docs\/wiki\/modules\.md/);
    assert.match(verdict.message, /modules\/sms\/x\.ts/);
    assert.doesNotMatch(verdict.message, /docs\/plans\/p\.md/);
  });
});

describe("checkMovedMain on a real repository", () => {
  let dir: string;
  const shas: Record<string, string> = {};

  const git = (...args: string[]): string =>
    execFileSync("git", args, { cwd: dir, encoding: "utf-8" }).trim();

  const commit = (name: string, path: string): void => {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${name}\n`);
    git("add", "--all");
    git("commit", "--quiet", "--message", name);
    shas[name] = git("rev-parse", "HEAD");
  };

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "saasaloy-main-moved-"));
    git("init", "--quiet", "--initial-branch=main");
    git("config", "user.email", "release@example.test");
    git("config", "user.name", "release");
    git("config", "commit.gpgsign", "false");
    commit("checked", "packages/cli/package.json");
    commit("plan", "docs/plans/p.md");
    commit("wiki", "docs/wiki/modules.md");
    git("switch", "--quiet", "--create", "side", shas.checked ?? "");
    commit("side", "docs/qa/q.md");
  });

  after(() => {
    rmSync(dir, { force: true, recursive: true });
  });

  it("passes the checked commit itself", () => {
    const verdict = checkMovedMain(dir, shas.checked ?? "", shas.checked ?? "");
    assert.equal(verdict.ok && !verdict.moved, true);
  });

  it("passes a plan commit on top", () => {
    const verdict = checkMovedMain(dir, shas.checked ?? "", shas.plan ?? "");
    assert.equal(verdict.ok && verdict.moved, true, verdict.message);
  });

  it("fails a wiki commit on top", () => {
    const verdict = checkMovedMain(dir, shas.checked ?? "", shas.wiki ?? "");
    assert.equal(verdict.ok, false);
    assert.match(verdict.message, /docs\/wiki\/modules\.md/);
  });

  it("fails when the checked commit is not an ancestor", () => {
    const verdict = checkMovedMain(dir, shas.side ?? "", shas.wiki ?? "");
    assert.equal(verdict.ok, false);
    assert.match(verdict.message, /not an ancestor/);
  });

  it("fails a short SHA", () => {
    const verdict = checkMovedMain(dir, "abc1234", shas.wiki ?? "");
    assert.equal(verdict.ok, false);
    assert.match(verdict.message, /40-character/);
  });
});
