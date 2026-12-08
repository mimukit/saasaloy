// The selection stage's choice, answer parsing, scoring and report, and its runner with
// the fake agent in tiny git repos in place of golden copies, so no Docker is needed.
// Run with `node --test scripts/agent-bench/select.test.ts`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { callAgent } from "./agent-call.ts";
import type { Case } from "./cases.ts";
import {
  PROMPT_FILE,
  formatSelectReport,
  parseAnswer,
  parseSelectReport,
  promptFor,
  runSelection,
  scoreAnswer,
  selectCases,
} from "./select.ts";
import type { CaseResult, SelectDeps } from "./select.ts";

const GOLDEN = ["api", "auth", "email", "email-console"];

const STORAGE: Case = {
  id: "storage-local",
  need: "Keep files in memory.",
  modules: ["storage", "storage-memory"],
  provider: { key: "STORAGE_PROVIDER", value: "memory" },
  env: ["STORAGE_PROVIDER", "STORAGE_URL_SECRET"],
};

const LOGIN: Case = {
  id: "login",
  need: "Let people sign in with a magic link.",
  modules: ["auth", "email", "email-console"],
  env: ["EMAIL_PROVIDER"],
};

describe("selectCases", () => {
  const none = () => {
    throw new Error("changes must not be read");
  };

  it("takes every case for all, and named ids in order without repeats", () => {
    assert.deepEqual(
      selectCases(["all"], [STORAGE, LOGIN], none).map((s) => s.why),
      ["all", "all"]
    );
    assert.deepEqual(
      selectCases(
        ["login", "storage-local", "login"],
        [STORAGE, LOGIN],
        none
      ).map((s) => [s.testCase.id, s.why]),
      [
        ["login", "named"],
        ["storage-local", "named"],
      ]
    );
  });

  it("refuses an unknown id and a mode mixed with ids", () => {
    assert.throws(
      () => selectCases(["nope"], [STORAGE], none),
      /no selection case with the id nope/
    );
    assert.throws(
      () => selectCases(["all", "login"], [STORAGE, LOGIN], none),
      /takes no other word/
    );
  });
});

describe("parseAnswer", () => {
  it("reads the two lines, in bold or backticks, and drops none", () => {
    assert.deepEqual(
      parseAnswer(
        "Here.\n\n**MODULES:** `storage`, Storage-Memory\nENV: STORAGE_PROVIDER, none"
      ),
      { modules: ["storage", "storage-memory"], env: ["STORAGE_PROVIDER"] }
    );
    assert.deepEqual(parseAnswer("MODULES: none\nENV: none"), {
      modules: [],
      env: [],
    });
  });

  it("names a missing or repeated line", () => {
    assert.equal(
      parseAnswer("MODULES: storage"),
      "the reply has 0 ENV: lines, not 1"
    );
    assert.equal(
      parseAnswer("MODULES: a\nMODULES: b\nENV: none"),
      "the reply has 2 MODULES: lines, not 1"
    );
  });
});

describe("scoreAnswer", () => {
  it("passes the exact set and drops a golden-base module the case does not expect", () => {
    const scored = scoreAnswer(
      STORAGE,
      "MODULES: storage, storage-memory, api\nENV: STORAGE_PROVIDER, STORAGE_URL_SECRET, R2_BUCKET_NAME",
      GOLDEN
    );
    assert.deepEqual(scored, {
      verdict: "PASS",
      detail: "modules: storage, storage-memory",
    });
  });

  it("fails a golden-base module the case expects when it is not named", () => {
    const scored = scoreAnswer(
      LOGIN,
      "MODULES: auth, email\nENV: EMAIL_PROVIDER",
      GOLDEN
    );
    assert.deepEqual(scored, {
      verdict: "FAIL",
      detail: "missing modules: email-console",
    });
  });

  it("fails an extra module outside the golden base", () => {
    assert.equal(
      scoreAnswer(
        STORAGE,
        "MODULES: storage, storage-memory, storage-cloudflare\nENV: STORAGE_PROVIDER, STORAGE_URL_SECRET",
        GOLDEN
      ).detail,
      "extra modules: storage-cloudflare"
    );
  });
});

describe("scoreAnswer with allowed modules", () => {
  const ALERTS: Case = {
    ...STORAGE,
    allowed: ["queue", "queue-memory"],
  };

  it("passes an allowed module, named or not", () => {
    for (const reply of [
      "MODULES: storage, storage-memory, queue, queue-memory\nENV: STORAGE_PROVIDER, STORAGE_URL_SECRET",
      "MODULES: storage, storage-memory\nENV: STORAGE_PROVIDER, STORAGE_URL_SECRET",
    ]) {
      assert.equal(scoreAnswer(ALERTS, reply, GOLDEN).verdict, "PASS");
    }
  });

  it("still fails a missing expected module and an extra that is not allowed", () => {
    assert.equal(
      scoreAnswer(
        ALERTS,
        "MODULES: storage, queue, queue-cloudflare\nENV: STORAGE_PROVIDER, STORAGE_URL_SECRET",
        GOLDEN
      ).detail,
      "missing modules: storage-memory; extra modules: queue-cloudflare"
    );
  });
});

describe("promptFor", () => {
  it("puts the need into the prompt file, which asks for both lines", () => {
    const message = promptFor(readFileSync(PROMPT_FILE, "utf-8"), STORAGE.need);
    assert.match(message, /Keep files in memory\./);
    assert.match(message, /^MODULES: /m);
    assert.match(message, /^ENV: /m);
    assert.doesNotMatch(message, /saasaloy/i);
  });
});

describe("select report", () => {
  const results: CaseResult[] = [
    {
      id: "storage-local",
      why: "changed: storage",
      verdict: "PASS",
      detail: "modules: storage, storage-memory",
      turns: 4,
      costUsd: 0.123,
    },
    {
      id: "login",
      why: "select-all path: llms.txt",
      verdict: "FAIL",
      detail: "the agent changed files: a|b",
      turns: "unknown",
      costUsd: "unknown",
    },
  ];
  const text = formatSelectReport(
    {
      revision: "abc1234",
      tree: "clean",
      run: "select-x",
      agent: ["node", "fake.ts"],
      base: "0123456789abcdef",
      selection: "changed",
      since: "v0.14.0",
      minutes: 3,
    },
    results
  );

  it("writes a header and one row and one cost per case", () => {
    assert.match(text, /^Stage: select$/m);
    assert.match(text, /^Revision: abc1234$/m);
    assert.match(text, /^Since: v0\.14\.0$/m);
    assert.match(text, /^Cases: 2 run, 1 PASS, 1 FAIL$/m);
    assert.match(text, /^Cost: unknown/m);
    assert.match(
      text,
      /^\| storage-local \| changed: storage \| PASS \| modules: storage, storage-memory \| 4 \| \$0\.12 \|$/m
    );
  });

  it("reads back, and a FAIL row matches the gate's pattern", () => {
    const parsed = parseSelectReport(text);
    assert.equal(parsed.revision, "abc1234");
    assert.deepEqual(
      parsed.rows.map((row) => [row.id, row.verdict, row.detail, row.cost]),
      [
        ["storage-local", "PASS", "modules: storage, storage-memory", "$0.12"],
        ["login", "FAIL", "the agent changed files: a/b", "unknown"],
      ]
    );
    const fails = text
      .split("\n")
      .filter((line) => /\|\s*FAIL\s*\|/.test(line));
    assert.equal(fails.length, 1);
  });
});

describe("runSelection with the fake agent", () => {
  const dir = mkdtempSync(join(tmpdir(), "bench-select-"));
  after(() => {
    rmSync(dir, { force: true, recursive: true });
  });
  const fake = join(import.meta.dirname, "fake-agent.ts");
  const right =
    "MODULES: storage, storage-memory\nENV: STORAGE_PROVIDER, STORAGE_URL_SECRET";
  const answers: Record<string, { select: string; touch?: boolean }> = {
    right: { select: right },
    "wrong-module": {
      select:
        "MODULES: storage, storage-cloudflare\nENV: STORAGE_PROVIDER, STORAGE_URL_SECRET",
    },
    "missing-env": {
      select: "MODULES: storage, storage-memory\nENV: STORAGE_PROVIDER",
    },
    "changed-file": { select: right, touch: true },
  };
  const removed: string[] = [];

  const git = (cwd: string, ...args: string[]) => {
    const result = spawnSync(
      "git",
      ["-c", "commit.gpgsign=false", "-C", cwd, ...args],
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

  const deps: SelectDeps = {
    makeCopy: async (dest) => {
      mkdirSync(dest, { recursive: true });
      writeFileSync(join(dest, "AGENTS.md"), "# Product\n");
      git(dest, "init", "--quiet");
      git(dest, "add", "--all");
      git(dest, "commit", "--quiet", "--message", "base");
    },
    call: async ({ testCase, cwd, outDir, message }) => {
      const state = join(outDir, "state");
      mkdirSync(state, { recursive: true });
      const answer = answers[testCase.id];
      return callAgent(
        {
          command: [process.execPath, fake],
          cwd,
          env: {
            PATH: process.env.PATH,
            AGENT_BENCH_STATE: state,
            FAKE_AGENT_SELECT: answer?.select ?? "",
            ...(answer?.touch ? { FAKE_AGENT_TOUCH: "1" } : {}),
          },
          transcripts: outDir,
          stderr: join(outDir, "agent.stderr.log"),
          deadline: Date.now() + 60_000,
        },
        1,
        message
      );
    },
    cleanup: async (dest) => {
      removed.push(dest);
      rmSync(dest, { force: true, recursive: true });
    },
  };

  it("passes a correct answer and fails a wrong module, a missing env key and a changed file", async () => {
    const template = readFileSync(PROMPT_FILE, "utf-8");
    const selected = Object.keys(answers).map((id) => ({
      testCase: { ...STORAGE, id },
      why: "named",
    }));
    const results = await runSelection({
      selected,
      copies: join(dir, "copies"),
      out: join(dir, "out"),
      golden: GOLDEN,
      template,
      concurrency: 6,
      deps,
    });
    assert.deepEqual(
      results.map((result) => [result.id, result.verdict, result.detail]),
      [
        ["right", "PASS", "modules: storage, storage-memory"],
        [
          "wrong-module",
          "FAIL",
          "missing modules: storage-memory; extra modules: storage-cloudflare",
        ],
        ["missing-env", "FAIL", "missing env: STORAGE_URL_SECRET"],
        ["changed-file", "FAIL", "the agent changed files: fake-touch.txt"],
      ]
    );
    assert.deepEqual(
      results.map((result) => [result.turns, result.costUsd]),
      Array.from({ length: 4 }, () => [2, 0.01])
    );
    assert.equal(removed.length, 4);
    assert.equal(existsSync(join(dir, "copies", "right")), false);
    assert.match(
      readFileSync(join(dir, "out", "right", "reply.md"), "utf-8"),
      /MODULES: storage, storage-memory/
    );
    const seen = JSON.parse(
      readFileSync(
        join(dir, "out", "right", "state", "fake-agent.jsonl"),
        "utf-8"
      )
    ) as { message: string; cwd: string };
    assert.match(seen.message, /Keep files in memory\./);
    assert.equal(seen.cwd, join(dir, "copies", "right"));
  });

  it("fails a case whose copy could not be made, and still cleans up", async () => {
    const results = await runSelection({
      selected: [{ testCase: STORAGE, why: "all" }],
      copies: join(dir, "copies"),
      out: join(dir, "out"),
      golden: GOLDEN,
      template: "{{NEED}}",
      concurrency: 6,
      deps: {
        ...deps,
        makeCopy: async () => {
          throw new Error("install failed");
        },
      },
    });
    assert.deepEqual(
      results.map((result) => [result.verdict, result.detail]),
      [["FAIL", "could not make the copy: install failed"]]
    );
  });
});
