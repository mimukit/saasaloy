// The golden base's pure parts (issue #431): the cache key, the arguments, the copy's
// branch and environment. Building a base and its copies takes minutes and Docker, so
// `node scripts/agent-bench/golden.ts --copies 2` is its manual check.
// Run with `pnpm test:scripts`.

import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import {
  COPY_SKIP,
  copyBranch,
  goldenEnv,
  listFiles,
  offlineEnv,
  parseGoldenArgs,
  parsePort,
  serverUrl,
  treeHash,
} from "./golden.ts";

const scratch = mkdtempSync(join(tmpdir(), "golden-test-"));
after(() => {
  rmSync(scratch, { force: true, recursive: true });
});

let trees = 0;
function tree(files: Record<string, string>): string {
  trees++;
  const dir = join(scratch, `tree-${String(trees)}`);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

const INPUTS = ["cli", "modules"];
const FILES = {
  "cli/index.js": "cli",
  "modules/a/registry-item.json": "{}",
  "modules/b/files/x.ts": "x",
};

describe("listFiles", () => {
  it("lists files sorted and relative, skipping node_modules", () => {
    const dir = tree({
      "b.txt": "",
      "a/z.txt": "",
      "a/node_modules/dep/index.js": "",
      "node_modules/x.js": "",
    });
    assert.deepEqual(listFiles(dir), ["a/z.txt", "b.txt"]);
  });

  it("returns nothing for a missing folder", () => {
    assert.deepEqual(listFiles(join(scratch, "missing")), []);
  });
});

describe("treeHash", () => {
  it("is the same for two trees with the same paths and contents", () => {
    assert.equal(treeHash(tree(FILES), INPUTS), treeHash(tree(FILES), INPUTS));
  });

  it("changes when a file's content changes", () => {
    assert.notEqual(
      treeHash(tree(FILES), INPUTS),
      treeHash(tree({ ...FILES, "modules/b/files/x.ts": "y" }), INPUTS)
    );
  });

  it("changes when a file is renamed or added", () => {
    const base = treeHash(tree(FILES), INPUTS);
    const { "modules/b/files/x.ts": moved, ...rest } = FILES;
    assert.notEqual(
      base,
      treeHash(tree({ ...rest, "modules/b/files/y.ts": moved }), INPUTS)
    );
    assert.notEqual(
      base,
      treeHash(tree({ ...FILES, "cli/extra.js": "" }), INPUTS)
    );
  });

  it("ignores node_modules and folders outside the inputs", () => {
    assert.equal(
      treeHash(tree(FILES), INPUTS),
      treeHash(
        tree({
          ...FILES,
          "modules/a/node_modules/dep.js": "dep",
          "other/file.txt": "other",
        }),
        INPUTS
      )
    );
  });

  it("hashes a symlink's target path", () => {
    const one = tree(FILES);
    const two = tree(FILES);
    symlinkSync("a", join(one, "modules/link"));
    symlinkSync("b", join(two, "modules/link"));
    assert.notEqual(treeHash(one, INPUTS), treeHash(two, INPUTS));
  });

  it("is 16 hex characters", () => {
    assert.match(treeHash(tree(FILES), INPUTS), /^[0-9a-f]{16}$/);
  });
});

describe("parseGoldenArgs", () => {
  it("defaults to no copies, the given runs folder and a build", () => {
    assert.deepEqual(parseGoldenArgs([], "/runs"), {
      copies: 0,
      runs: "/runs",
      build: true,
      unknown: [],
    });
  });

  it("reads --copies, --runs and --no-build", () => {
    assert.deepEqual(
      parseGoldenArgs(
        ["--copies", "2", "--runs", "/tmp/bench", "--no-build"],
        "/runs"
      ),
      { copies: 2, runs: "/tmp/bench", build: false, unknown: [] }
    );
  });

  it("reports a bad count, a missing value and an unknown flag", () => {
    assert.deepEqual(
      parseGoldenArgs(["--copies", "two", "--keep", "--runs"], "/runs").unknown,
      ["--copies two", "--keep", "--runs"]
    );
  });
});

describe("parsePort and serverUrl", () => {
  it("reads the host port of `docker port`", () => {
    assert.equal(parsePort("127.0.0.1:32768\n"), 32_768);
    assert.equal(parsePort(""), undefined);
  });

  it("names the maintenance database on localhost", () => {
    assert.equal(
      serverUrl(32_768),
      "postgres://postgres:postgres@127.0.0.1:32768/postgres"
    );
  });
});

describe("copyBranch", () => {
  it("gives each copy folder its own branch", () => {
    assert.equal(copyBranch("/runs/copies/copy-1"), "bench-copy-1");
    assert.notEqual(copyBranch("/r/copy-1"), copyBranch("/r/copy-2"));
  });

  it("slugifies the folder name", () => {
    assert.equal(copyBranch("/r/Storage Local_1"), "bench-storage-local-1");
    assert.equal(copyBranch("/r/__"), "bench-copy");
  });
});

describe("the copy and its environment", () => {
  it("skips node_modules and the turbo cache", () => {
    assert.ok(COPY_SKIP.has("node_modules"));
    assert.ok(COPY_SKIP.has(".turbo"));
  });

  it("stops git at the runs folder and drops tokens", () => {
    const env = goldenEnv("/runs", { GH_TOKEN: "x", PATH: "/bin" });
    assert.equal(env.GIT_CEILING_DIRECTORIES, "/runs");
    assert.equal(env.GH_TOKEN, undefined);
    assert.equal(env.PATH, "/bin");
    assert.ok(env.SAASALOY_REGISTRY_DIR?.endsWith("/modules"));
    assert.ok(env.GIT_AUTHOR_NAME);
  });

  it("points every proxy at a closed port and keeps localhost direct", () => {
    const env = offlineEnv({ PATH: "/bin" });
    assert.equal(env.npm_config_offline, "true");
    assert.equal(env.HTTPS_PROXY, "http://127.0.0.1:9");
    assert.equal(env.https_proxy, "http://127.0.0.1:9");
    assert.match(env.NO_PROXY ?? "", /localhost/);
    assert.equal(env.PATH, "/bin");
  });
});
