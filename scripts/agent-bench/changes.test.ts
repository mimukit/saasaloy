// The agent-facing change set and the cases `--select changed` takes from it (issue #431).
// Run with `node --test scripts/agent-bench/changes.test.ts`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { selectAllHits } from "../bench-gate.ts";
import type { Case } from "./cases.ts";
import {
  agentFacingChanges,
  isPinOnly,
  parseNumstat,
  readChangeSet,
  withoutPins,
} from "./changes.ts";
import type { ChangeSet, DescriptorPair } from "./changes.ts";
import { selectCases } from "./select.ts";

const MODULES = [
  { name: "api", dependsOn: [] },
  { name: "storage", dependsOn: ["api"] },
  { name: "storage-memory", dependsOn: ["storage"] },
  { name: "file-uploads", dependsOn: ["storage-memory"] },
  { name: "sms", dependsOn: ["api"] },
];

function descriptor(fields: Record<string, unknown> = {}): string {
  return JSON.stringify(
    {
      name: "storage",
      description: "Files.",
      requires: { saasaloy: ">=0.10.0" },
      dependsOn: ["api"],
      dependencies: ["aws4fetch@1.0.20", "@scope/pkg@2.0.0"],
      patches: [
        {
          file: "packages/storage/package.json",
          kind: "package-json-dependency",
          section: "dependencies",
          name: "aws4fetch",
          range: "1.0.20",
        },
      ],
      ...fields,
    },
    null,
    2
  );
}

const CASES: Case[] = [
  {
    id: "files",
    need: "Keep files.",
    modules: ["storage", "storage-memory"],
    env: [],
  },
  {
    id: "uploads",
    need: "Let users attach things.",
    modules: ["file-uploads", "storage", "storage-memory"],
    env: [],
  },
  { id: "texts", need: "Send texts.", modules: ["sms"], env: [] },
];

function changeSet(
  files: { path: string; lines: number }[],
  descriptors = new Map<string, DescriptorPair>()
): ChangeSet {
  return {
    since: "v0.0.1",
    selectAll: selectAllHits(files.map((file) => file.path)),
    modules: agentFacingChanges({ files, descriptors, modules: MODULES }),
  };
}

describe("isPinOnly", () => {
  it("is true when only requires, dependency versions and patch ranges change", () => {
    const bumped = descriptor({
      requires: { saasaloy: ">=0.14.0" },
      dependencies: ["aws4fetch@1.0.21", "@scope/pkg@2.1.0"],
      patches: [
        {
          file: "packages/storage/package.json",
          kind: "package-json-dependency",
          section: "dependencies",
          name: "aws4fetch",
          range: "1.0.21",
        },
      ],
    });
    assert.equal(isPinOnly(descriptor(), bumped), true);
  });

  it("is false when another field, or a dependency name, changes", () => {
    assert.equal(
      isPinOnly(descriptor(), descriptor({ description: "Other." })),
      false
    );
    assert.equal(
      isPinOnly(
        descriptor(),
        descriptor({ dependencies: ["aws4fetch@1.0.20", "other@2.0.0"] })
      ),
      false
    );
    assert.equal(isPinOnly(descriptor(), "{ broken"), false);
  });

  it("keeps a scoped package's name", () => {
    assert.deepEqual(
      (
        withoutPins({ devDependencies: ["@types/node@24.0.0"] }) as {
          devDependencies: string[];
        }
      ).devDependencies,
      ["@types/node"]
    );
  });
});

describe("agentFacingChanges", () => {
  it("selects no case for a pin-only descriptor diff", () => {
    const set = changeSet(
      [{ path: "modules/storage/registry-item.json", lines: 4 }],
      new Map([
        [
          "storage",
          {
            before: descriptor(),
            after: descriptor({ requires: { saasaloy: ">=0.14.0" } }),
          },
        ],
      ])
    );
    assert.deepEqual(set.modules, []);
    assert.deepEqual(
      selectCases(["changed"], CASES, () => set),
      []
    );
  });

  it("counts a descriptor change beyond pins, and a new descriptor", () => {
    const set = changeSet(
      [
        { path: "modules/storage/registry-item.json", lines: 2 },
        { path: "modules/sms/registry-item.json", lines: 30 },
      ],
      new Map([
        [
          "storage",
          {
            before: descriptor(),
            after: descriptor({ description: "Other." }),
          },
        ],
        ["sms", { after: descriptor({ name: "sms" }) }],
      ])
    );
    assert.deepEqual(
      set.modules.map((change) => [change.module, change.lines]),
      [
        ["file-uploads", 0],
        ["sms", 30],
        ["storage", 2],
        ["storage-memory", 0],
      ]
    );
  });

  it("selects a skill change's cases and its dependsOn dependents' cases", () => {
    const set = changeSet([
      { path: "modules/storage-memory/skills/x/SKILL.md", lines: 7 },
      { path: "modules/storage-memory/files/memory.ts", lines: 3 },
      { path: "modules/storage-memory/README.md", lines: 50 },
    ]);
    assert.deepEqual(set.modules, [
      { module: "file-uploads", lines: 0, paths: [], via: ["storage-memory"] },
      {
        module: "storage-memory",
        lines: 10,
        paths: [
          "modules/storage-memory/skills/x/SKILL.md",
          "modules/storage-memory/files/memory.ts",
        ],
        via: [],
      },
    ]);
    assert.deepEqual(
      selectCases(["changed"], CASES, () => set).map(({ testCase, why }) => [
        testCase.id,
        why,
      ]),
      [
        ["files", "changed: storage-memory"],
        ["uploads", "changed: file-uploads, storage-memory"],
      ]
    );
  });

  it("follows dependsOn through more than one step", () => {
    const set = changeSet([{ path: "modules/api/skills/a.md", lines: 1 }]);
    assert.deepEqual(
      set.modules.map((change) => [change.module, change.via]),
      [
        ["api", []],
        ["file-uploads", ["api"]],
        ["sms", ["api"]],
        ["storage", ["api"]],
        ["storage-memory", ["api"]],
      ]
    );
  });

  it("leaves out a removed module", () => {
    const set = changeSet([{ path: "modules/gone/skills/a.md", lines: 9 }]);
    assert.deepEqual(set.modules, []);
  });
});

describe("select-all paths", () => {
  it("selects every case when llms.txt changes", () => {
    const set = changeSet([
      { path: "llms.txt", lines: 1 },
      { path: "README.md", lines: 1 },
    ]);
    assert.deepEqual(set.selectAll, ["llms.txt"]);
    const selected = selectCases([], CASES, () => set);
    assert.deepEqual(
      selected.map(({ testCase }) => testCase.id),
      ["files", "uploads", "texts"]
    );
    assert.equal(selected[0]?.why, "select-all path: llms.txt");
  });

  it("covers the setup skill folder, the base AGENTS.md and list.ts, nothing else", () => {
    assert.deepEqual(
      selectAllHits([
        "packages/cli/templates/base/_agents/skills/saasaloy-setup/SKILL.md",
        "packages/cli/templates/base/_agents/skills/saasaloy-build/SKILL.md",
        "packages/cli/templates/base/AGENTS.md",
        "packages/cli/src/commands/list.ts",
        "packages/cli/src/commands/list.test.ts",
        "docs/llms.txt",
      ]),
      [
        "packages/cli/templates/base/_agents/skills/saasaloy-setup/SKILL.md",
        "packages/cli/templates/base/AGENTS.md",
        "packages/cli/src/commands/list.ts",
      ]
    );
  });
});

describe("parseNumstat", () => {
  it("adds the two counts and counts a binary file as 1", () => {
    assert.deepEqual(parseNumstat("3\t2\ta.ts\n-\t-\tlogo.png\n"), [
      { path: "a.ts", lines: 5 },
      { path: "logo.png", lines: 1 },
    ]);
  });
});

describe("readChangeSet", () => {
  const dir = mkdtempSync(join(tmpdir(), "bench-changes-"));
  after(() => {
    rmSync(dir, { force: true, recursive: true });
  });

  it("reads the diff since a tag from git", () => {
    const git = (...args: string[]) => {
      const result = spawnSync(
        "git",
        [
          "-c",
          "commit.gpgsign=false",
          "-c",
          "tag.gpgsign=false",
          "-C",
          dir,
          ...args,
        ],
        {
          encoding: "utf-8",
          env: {
            ...process.env,
            GIT_AUTHOR_NAME: "t",
            GIT_AUTHOR_EMAIL: "t@t.invalid",
            GIT_COMMITTER_NAME: "t",
            GIT_COMMITTER_EMAIL: "t@t.invalid",
          },
        }
      );
      assert.equal(result.status, 0, result.stderr);
    };
    const write = (path: string, text: string) => {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    git("init", "--quiet");
    write("modules/storage/registry-item.json", descriptor());
    write("modules/sms/skills/sms/SKILL.md", "one\n");
    git("add", "--all");
    git("commit", "--quiet", "--message", "one");
    git("tag", "--annotate", "--message", "v0.0.1", "v0.0.1");
    write(
      "modules/storage/registry-item.json",
      descriptor({ requires: { saasaloy: ">=0.2.0" } })
    );
    write("modules/sms/skills/sms/SKILL.md", "one\ntwo\n");
    git("commit", "--quiet", "--all", "--message", "two");

    const set = readChangeSet(dir, MODULES);
    assert.equal(set.since, "v0.0.1");
    assert.deepEqual(set.selectAll, []);
    assert.deepEqual(
      set.modules.map((change) => [change.module, change.lines]),
      [["sms", 1]]
    );
  });
});
