// Tests for ./prune.ts.

import { describe, expect, it } from "vitest";
import {
  branchDatabaseName,
  testDatabaseName,
  workerDatabaseName,
} from "./branch-name";
import { looksForeign, planPrune, readRefs } from "./prune";
import type { DatabaseInfo, PruneInput, SkipReason } from "./prune";

const PREFIX = "app_dev";
const CLONE = "aaaaaaaaaaaa";
const OTHER = "bbbbbbbbbbbb";

function db(
  branch: string | undefined,
  options: {
    clone?: string;
    sessions?: number;
    test?: boolean;
    prefix?: string;
  } = {}
): DatabaseInfo {
  const dev = branch ? branchDatabaseName(PREFIX, branch) : PREFIX;
  const name = options.test ? testDatabaseName(dev) : dev;
  return {
    name,
    sessions: options.sessions ?? 0,
    ...(branch
      ? {
          mapping: {
            prefix: options.prefix ?? PREFIX,
            branch,
            worktree: `/w/${branch}`,
            clone: options.clone ?? CLONE,
          },
        }
      : {}),
  };
}

function input(over: Partial<PruneInput>): PruneInput {
  return {
    prefix: PREFIX,
    clone: CLONE,
    databases: [],
    localBranches: ["main"],
    remoteBranches: ["main"],
    mergedPr: () => "not merged",
    includeUnmapped: false,
    ...over,
  };
}

function reasons(
  plan: ReturnType<typeof planPrune>
): Record<string, SkipReason> {
  return Object.fromEntries(
    plan.skipped.map((skip) => [skip.database.name, skip.reason])
  );
}

describe(planPrune, () => {
  it("drops this clone's databases for a closed branch, test database included", () => {
    const plan = planPrune(
      input({ databases: [db("feat-b"), db("feat-b", { test: true })] })
    );

    expect(plan.candidates.map((d) => d.name)).toStrictEqual([
      branchDatabaseName(PREFIX, "feat-b"),
      testDatabaseName(branchDatabaseName(PREFIX, "feat-b")),
    ]);
    expect(plan.skipped).toStrictEqual([]);
  });

  it("never drops the default database or its test database: default", () => {
    const main = { name: PREFIX, sessions: 0 };
    const mainTest = { name: testDatabaseName(PREFIX), sessions: 0 };
    const plan = planPrune(input({ databases: [main, mainTest] }));

    expect(plan.candidates).toStrictEqual([]);
    expect(reasons(plan)).toStrictEqual({
      [PREFIX]: "default",
      [mainTest.name]: "default",
    });
  });

  it("keeps a branch that is still local or on a remote: branch open", () => {
    const plan = planPrune(
      input({
        databases: [db("feat-a"), db("feat-r")],
        localBranches: ["main", "feat-a"],
        remoteBranches: ["main", "feat-r"],
      })
    );

    expect(plan.candidates).toStrictEqual([]);
    expect(Object.values(reasons(plan))).toStrictEqual([
      "branch open",
      "branch open",
    ]);
  });

  it("keeps another clone's database with no merged PR: foreign, no merged PR", () => {
    const asked: string[] = [];
    const plan = planPrune(
      input({
        databases: [db("feat-x", { clone: OTHER })],
        mergedPr: (branch) => {
          asked.push(branch);
          return "not merged";
        },
      })
    );

    expect(asked).toStrictEqual(["feat-x"]);
    expect(Object.values(reasons(plan))).toStrictEqual([
      "foreign, no merged PR",
    ]);
  });

  it("keeps another clone's database when gh is missing: foreign, gh missing", () => {
    const plan = planPrune(
      input({
        databases: [db("feat-x", { clone: OTHER })],
        mergedPr: () => "gh missing",
      })
    );

    expect(Object.values(reasons(plan))).toStrictEqual(["foreign, gh missing"]);
  });

  it("drops another clone's database once its PR merged", () => {
    const plan = planPrune(
      input({
        databases: [db("feat-x", { clone: OTHER })],
        mergedPr: () => "merged",
      })
    );

    expect(plan.candidates).toHaveLength(1);
  });

  it("never asks gh about this clone's databases", () => {
    planPrune(
      input({
        databases: [db("feat-b")],
        mergedPr: () =>
          expect.unreachable("gh asked about a database of this clone"),
      })
    );
  });

  it("keeps a database with no mapping: unmapped", () => {
    const plan = planPrune(
      input({
        databases: [{ name: branchDatabaseName(PREFIX, "old"), sessions: 0 }],
      })
    );

    expect(Object.values(reasons(plan))).toStrictEqual(["unmapped"]);
  });

  it("judges an unmapped database by the refs with --include-unmapped", () => {
    const open = { name: branchDatabaseName(PREFIX, "feat-a"), sessions: 0 };
    const openTest = { name: testDatabaseName(open.name), sessions: 0 };
    const closed = { name: branchDatabaseName(PREFIX, "old"), sessions: 0 };
    const plan = planPrune(
      input({
        databases: [open, openTest, closed],
        localBranches: ["main", "feat-a"],
        includeUnmapped: true,
      })
    );

    expect(plan.candidates.map((d) => d.name)).toStrictEqual([closed.name]);
    expect(reasons(plan)).toStrictEqual({
      [open.name]: "branch open",
      [openTest.name]: "branch open",
    });
  });

  // `app_dev` also matches the names of a project whose prefix is `app_dev_tools_dev`.
  it("keeps a database another project mapped: other project", () => {
    const other = {
      name: "app_dev_tools_dev_feat_b",
      sessions: 0,
      mapping: {
        prefix: "app_dev_tools_dev",
        branch: "feat-b",
        worktree: "/w/tools",
        clone: CLONE,
      },
    };
    const plan = planPrune(
      input({ databases: [other], mergedPr: () => "merged" })
    );

    expect(plan.candidates).toStrictEqual([]);
    expect(Object.values(reasons(plan))).toStrictEqual(["other project"]);
  });

  it("keeps an unmapped name of another project with --include-unmapped: other project", () => {
    const names = [
      "app_dev_tools_dev",
      "app_dev_tools_dev_test",
      "app_dev_tools_dev_feat_b",
    ];
    const plan = planPrune(
      input({
        databases: names.map((name) => ({ name, sessions: 0 })),
        includeUnmapped: true,
      })
    );

    expect(plan.candidates).toStrictEqual([]);
    expect(Object.values(reasons(plan))).toStrictEqual([
      "other project",
      "other project",
      "other project",
    ]);
  });

  it("keeps a candidate with an open session: in use", () => {
    const plan = planPrune(
      input({ databases: [db("feat-b", { sessions: 1 })] })
    );

    expect(plan.candidates).toStrictEqual([]);
    expect(Object.values(reasons(plan))).toStrictEqual(["in use"]);
  });
});

describe("planPrune: worker clones", () => {
  /** An unmapped worker clone of `base`, as `CREATE DATABASE ... TEMPLATE` leaves it. */
  function clone(
    base: DatabaseInfo,
    worker: number,
    sessions = 0
  ): DatabaseInfo {
    return { name: workerDatabaseName(base.name, worker), sessions };
  }

  it("keeps a clone while its test database is kept: base kept", () => {
    const test = db("feat-a", { test: true });
    const plan = planPrune(
      input({
        databases: [test, clone(test, 1), clone(test, 2)],
        localBranches: ["main", "feat-a"],
      })
    );

    expect(plan.candidates).toStrictEqual([]);
    expect(reasons(plan)).toStrictEqual({
      [test.name]: "branch open",
      [clone(test, 1).name]: "base kept",
      [clone(test, 2).name]: "base kept",
    });
  });

  it("keeps the clones of the default test database: base kept", () => {
    const mainTest = { name: testDatabaseName(PREFIX), sessions: 0 };
    const plan = planPrune(
      input({ databases: [mainTest, clone(mainTest, 1)] })
    );

    expect(plan.candidates).toStrictEqual([]);
    expect(reasons(plan)[clone(mainTest, 1).name]).toBe("base kept");
  });

  it("drops a clone with its test database once the branch closes", () => {
    const test = db("feat-b", { test: true });
    const plan = planPrune(input({ databases: [clone(test, 1), test] }));

    expect(plan.candidates.map((d) => d.name)).toStrictEqual([
      test.name,
      clone(test, 1).name,
    ]);
  });

  it("drops a clone whose test database is gone, without --include-unmapped", () => {
    const test = db("feat-b", { test: true });
    const plan = planPrune(input({ databases: [clone(test, 3)] }));

    expect(plan.candidates.map((d) => d.name)).toStrictEqual([
      clone(test, 3).name,
    ]);
  });

  it("keeps a clone of a long test database while its base is kept", () => {
    const test = db(`feature-${"x".repeat(80)}`, { test: true });
    const plan = planPrune(
      input({
        databases: [test, clone(test, 2)],
        localBranches: ["main", `feature-${"x".repeat(80)}`],
      })
    );

    expect(reasons(plan)[clone(test, 2).name]).toBe("base kept");
  });

  it("keeps a clone with an open session even when its base goes: in use", () => {
    const test = db("feat-b", { test: true });
    const plan = planPrune(input({ databases: [test, clone(test, 1, 1)] }));

    expect(plan.candidates.map((d) => d.name)).toStrictEqual([test.name]);
    expect(reasons(plan)[clone(test, 1).name]).toBe("in use");
  });

  it("judges a mapped branch database whose name ends in _w<N> as a branch", () => {
    const branch = db("feat-w2");
    const plan = planPrune(
      input({ databases: [branch], localBranches: ["main", "feat-w2"] })
    );

    expect(reasons(plan)).toStrictEqual({ [branch.name]: "branch open" });
  });
});

describe(looksForeign, () => {
  it("flags a dev segment after the prefix and nothing else", () => {
    expect(looksForeign("app_dev", "app_dev_tools_dev")).toBeTruthy();
    expect(
      looksForeign("app_dev", "app_dev_tools_dev_feat_a_test")
    ).toBeTruthy();
    expect(looksForeign("app_dev", "app_dev_feat_a")).toBeFalsy();
    expect(looksForeign("app_dev", "app_dev_devices")).toBeFalsy();
    expect(looksForeign("app_dev", "app_dev_issue_7_abcdef_test")).toBeFalsy();
    expect(looksForeign("app_dev", "app_dev")).toBeFalsy();
  });
});

describe(readRefs, () => {
  it("splits local and remote names and drops the remote HEAD", () => {
    expect(
      readRefs([
        "refs/heads/main",
        "refs/heads/feat/a",
        "refs/remotes/origin/HEAD",
        "refs/remotes/origin/main",
        "refs/remotes/upstream/feat/b",
      ])
    ).toStrictEqual({ local: ["main", "feat/a"], remote: ["main", "feat/b"] });
  });
});
