// The wiring stage's plan, checks and report, and its runner with the fake agent in tiny
// git repos in place of golden copies, with `pnpm check`, the dev servers and the probe
// injected, so no Docker and no real project is needed.
// Run with `node --test scripts/agent-bench/wire.test.ts`.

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
import type { ChangeSet, ModuleChange } from "./changes.ts";
import {
  WIRE_PROMPT_FILE,
  caseForModule,
  formatWireReport,
  parseEnvFile,
  parseWireReport,
  planWiring,
  runWiring,
  selectionLabel,
  staticProblems,
  tellsToSet,
  writeSecrets,
  wiredModules,
} from "./wire.ts";
import type { TaskResult, WireDeps } from "./wire.ts";

const GOLDEN = ["api", "auth", "email", "email-console"];

const STORAGE_LOCAL: Case = {
  id: "storage-local",
  need: "Keep files in memory, and answer `files ok` at /status/files.",
  modules: ["storage", "storage-memory"],
  provider: { key: "STORAGE_PROVIDER", value: "memory" },
  env: ["STORAGE_PROVIDER", "STORAGE_URL_SECRET"],
  probe: { run: 'curl -s "$API_URL/status/files"', expect: "files ok" },
};

const STORAGE_R2: Case = {
  id: "storage-r2",
  need: "Keep files in R2.",
  modules: ["storage", "storage-cloudflare"],
  provider: { key: "STORAGE_PROVIDER", value: "cloudflare" },
  env: ["STORAGE_PROVIDER", "STORAGE_URL_SECRET"],
};

const ATTACHMENTS: Case = {
  id: "user-attachments",
  need: "Let users attach files.",
  modules: ["file-uploads", "storage", "storage-memory"],
  provider: { key: "STORAGE_PROVIDER", value: "memory" },
  env: ["STORAGE_PROVIDER", "STORAGE_URL_SECRET"],
};

const KV_LOCAL: Case = {
  id: "kv-local",
  need: "Cache values.",
  modules: ["kv", "kv-memory"],
  provider: { key: "KV_PROVIDER", value: "memory" },
  env: ["KV_PROVIDER"],
};

const LOGIN: Case = {
  id: "login",
  need: "Let people sign in.",
  modules: ["auth", "email", "email-console"],
  env: ["EMAIL_PROVIDER"],
};

const PLUNK: Case = {
  id: "email-plunk",
  need: "Send mail through Plunk.",
  modules: ["email", "email-plunk"],
  provider: { key: "EMAIL_PROVIDER", value: "plunk" },
  env: ["EMAIL_PROVIDER", "PLUNK_API_KEY"],
};

const QUEUE: Case = {
  id: "queue-local",
  need: "Run jobs later.",
  modules: ["queue", "queue-memory"],
  provider: { key: "QUEUE_PROVIDER", value: "memory" },
  env: ["QUEUE_PROVIDER"],
};

const CASES = [
  STORAGE_LOCAL,
  STORAGE_R2,
  ATTACHMENTS,
  KV_LOCAL,
  LOGIN,
  PLUNK,
  QUEUE,
];

function change(module: string, lines: number, via: string[] = []) {
  return { module, lines, paths: [], via } satisfies ModuleChange;
}

function changeSet(modules: ModuleChange[]): () => ChangeSet {
  return () => ({ since: "v0.14.0", selectAll: [], modules });
}

describe("caseForModule", () => {
  it("prefers a case with a probe, then the fewest modules, then the id", () => {
    assert.equal(caseForModule("storage", CASES)?.id, "storage-local");
    assert.equal(
      caseForModule("storage", [ATTACHMENTS, STORAGE_R2])?.id,
      "storage-r2"
    );
    assert.equal(
      caseForModule("storage-memory", [ATTACHMENTS, STORAGE_LOCAL])?.id,
      "storage-local"
    );
    assert.equal(caseForModule("sms", CASES), undefined);
  });
});

describe("planWiring", () => {
  const never = () => {
    throw new Error("changes must not be read");
  };

  it("orders --wire changed --max 6: never wired first, then the largest diff, the rest waiting", () => {
    const plan = planWiring({
      words: ["changed"],
      cases: CASES,
      golden: GOLDEN,
      wired: new Set(["storage", "kv", "queue", "storage-cloudflare"]),
      max: 6,
      changes: changeSet([
        change("email", 3),
        change("email-plunk", 1),
        change("kv", 40),
        change("kv-memory", 0, ["kv"]),
        change("queue", 2),
        change("storage", 90),
        change("storage-cloudflare", 30),
        change("storage-memory", 5),
        change("file-uploads", 7),
        change("auth", 50),
      ]),
    });
    assert.deepEqual(
      plan.tasks.map((task) => [task.testCase.id, task.why]),
      [
        ["user-attachments", "file-uploads: never wired, 7 lines"],
        [
          "storage-local",
          "storage-memory: never wired, 5 lines; storage: 90 lines",
        ],
        [
          "email-plunk",
          "email: never wired, 3 lines; email-plunk: never wired, 1 line",
        ],
        ["kv-local", "kv-memory: never wired, 0 lines via kv; kv: 40 lines"],
        ["storage-r2", "storage-cloudflare: 30 lines"],
        ["queue-local", "queue: 2 lines"],
      ]
    );
    assert.deepEqual(plan.waiting, []);
    assert.deepEqual(plan.uncovered, ["auth"]);
    assert.equal(plan.since, "v0.14.0");
  });

  it("lists the modules over the limit as waiting, in order", () => {
    const plan = planWiring({
      words: [],
      cases: CASES,
      golden: GOLDEN,
      wired: new Set(["kv"]),
      max: 2,
      changes: changeSet([
        change("kv", 40),
        change("queue", 2),
        change("storage-cloudflare", 30),
        change("storage", 9),
      ]),
    });
    assert.deepEqual(
      plan.tasks.map((task) => task.testCase.id),
      ["storage-r2", "storage-local"]
    );
    assert.deepEqual(plan.waiting, [
      { module: "queue", caseId: "queue-local", why: "never wired, 2 lines" },
      { module: "kv", caseId: "kv-local", why: "40 lines" },
    ]);
  });

  it("defaults --wire changed to 6 tasks", () => {
    const many = Array.from({ length: 8 }, (_, index) => ({
      id: `case-${String(index)}`,
      need: "x",
      modules: [`m${String(index)}`],
      env: [],
    }));
    const plan = planWiring({
      words: ["changed"],
      cases: many,
      golden: GOLDEN,
      wired: new Set(),
      changes: changeSet(
        many.map((testCase, index) => change(testCase.modules[0] ?? "", index))
      ),
    });
    assert.equal(plan.tasks.length, 6);
    assert.deepEqual(
      plan.waiting.map((item) => item.module),
      ["m1", "m0"]
    );
  });

  it("runs every wiring case for all, and named ids; refuses selection-only and unknown ids", () => {
    const all = planWiring({
      words: ["all"],
      cases: CASES,
      golden: GOLDEN,
      wired: new Set(),
      changes: never,
    });
    assert.deepEqual(all.tasks.map((task) => task.testCase.id).toSorted(), [
      "email-plunk",
      "kv-local",
      "queue-local",
      "storage-local",
      "storage-r2",
      "user-attachments",
    ]);
    assert.deepEqual(
      planWiring({
        words: ["kv-local", "storage-r2", "kv-local"],
        cases: CASES,
        golden: GOLDEN,
        wired: new Set(),
        changes: never,
      }).tasks.map((task) => [task.testCase.id, task.why]),
      [
        ["kv-local", "named"],
        ["storage-r2", "named"],
      ]
    );
    assert.throws(
      () =>
        planWiring({
          words: ["login"],
          cases: CASES,
          golden: GOLDEN,
          wired: new Set(),
          changes: never,
        }),
      /selection-only/
    );
    assert.throws(
      () =>
        planWiring({
          words: ["nope"],
          cases: CASES,
          golden: GOLDEN,
          wired: new Set(),
          changes: never,
        }),
      /no case with the id nope/
    );
    assert.throws(
      () =>
        planWiring({
          words: ["all", "kv-local"],
          cases: CASES,
          golden: GOLDEN,
          wired: new Set(),
          changes: never,
        }),
      /takes no other word/
    );
  });

  it("labels the selection with the --max that applied", () => {
    assert.equal(selectionLabel([]), "changed --max 6");
    assert.equal(selectionLabel(["changed"], 3), "changed --max 3");
    assert.equal(selectionLabel(["all"]), "all");
    assert.equal(
      selectionLabel(["kv-local", "storage-r2"], 1),
      "kv-local storage-r2"
    );
  });
});

const RESULT: TaskResult = {
  modules: ["storage", "storage-memory"],
  id: "storage-local",
  why: "storage: never wired, 12 lines",
  verdict: "PASS",
  detail: 'static checks, pnpm check and probe "files ok"',
  minutes: 7.4,
  turns: 41,
  costUsd: 1.234,
};

describe("the wiring report", () => {
  const header = {
    revision: "abc123",
    tree: "clean" as const,
    run: "wire-1",
    agent: ["node", "claude.ts"],
    base: "39146f3e96e85a15",
    selection: "changed --max 6",
    since: "v0.14.0",
    minutes: 12,
  };

  it("round-trips the rows and the waiting list, with a | in a cell", () => {
    const failed: TaskResult = {
      ...RESULT,
      modules: ["kv", "kv-memory"],
      id: "kv-local",
      verdict: "FAIL",
      detail: "pnpm check exited 1 | see log",
      turns: "unknown",
      costUsd: "unknown",
    };
    const text = formatWireReport(
      header,
      [RESULT, failed],
      [{ module: "queue", caseId: "queue-local", why: "never wired, 2 lines" }]
    );
    assert.match(text, /^Stage: wire$/m);
    assert.match(text, /^Wiring selection: changed --max 6$/m);
    assert.match(text, /^Since: v0.14.0$/m);
    assert.match(
      text,
      /^Tasks: 2 run, 1 PASS, 1 FAIL, 1 module\(s\) waiting$/m
    );
    assert.match(text, /^Cost: unknown/m);
    assert.match(text, /\|\s*FAIL\s*\|/);
    assert.match(
      text,
      /^\| storage, storage-memory \| storage-local \| storage: never wired, 12 lines \| PASS \| .* \| 7\.4 \| 41 \| \$1\.23 \|$/m
    );
    const parsed = parseWireReport(text);
    assert.equal(parsed.revision, "abc123");
    assert.deepEqual(parsed.waiting, ["queue"]);
    assert.deepEqual(parsed.rows, [
      {
        modules: ["storage", "storage-memory"],
        id: "storage-local",
        why: "storage: never wired, 12 lines",
        verdict: "PASS",
        detail: 'static checks, pnpm check and probe "files ok"',
        minutes: "7.4",
        turns: "41",
        cost: "$1.23",
      },
      {
        modules: ["kv", "kv-memory"],
        id: "kv-local",
        why: "storage: never wired, 12 lines",
        verdict: "FAIL",
        detail: "pnpm check exited 1 / see log",
        minutes: "7.4",
        turns: "unknown",
        cost: "unknown",
      },
    ]);
  });

  it("reads no row from another stage's table, and none for an empty run", () => {
    const empty = formatWireReport(header, [], []);
    assert.deepEqual(parseWireReport(empty), {
      revision: "abc123",
      rows: [],
      waiting: [],
    });
    const select =
      "| Case | Why | Result | Detail | Turns | Cost |\n|---|---|---|---|---|---|\n| a | b | PASS | c | d | e | f | g |";
    assert.deepEqual(parseWireReport(select).rows, []);
  });

  it("collects the wired modules from every report in a folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "wire-history-"));
    try {
      writeFileSync(
        join(dir, "0040-research-agent-bench-v0-15-0-2026-12-20.md"),
        `# Release\n\n${formatWireReport(header, [RESULT], [])}\n`
      );
      writeFileSync(join(dir, "0001-research-other.md"), "# Other\n");
      assert.deepEqual([...wiredModules(dir)].toSorted(), [
        "storage",
        "storage-memory",
      ]);
      assert.deepEqual([...wiredModules(join(dir, "missing"))], []);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("parseEnvFile", () => {
  it("reads keys and values, without quotes or comments", () => {
    const values = parseEnvFile(
      '# STORAGE_PROVIDER=nope\nSTORAGE_PROVIDER="memory"\nKV_PROVIDER=\nexport A=1\n'
    );
    assert.deepEqual(
      [...values],
      [
        ["STORAGE_PROVIDER", "memory"],
        ["KV_PROVIDER", ""],
        ["A", "1"],
      ]
    );
  });
});

describe("runWiring with the fake agent", () => {
  const dir = mkdtempSync(join(tmpdir(), "wire-run-"));
  after(() => {
    rmSync(dir, { force: true, recursive: true });
  });
  const fake = join(import.meta.dirname, "fake-agent.ts");

  const git = (cwd: string, ...args: string[]): string => {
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
    return result.stdout;
  };

  const wired = {
    FAKE_AGENT_WIRE: "edit",
    FAKE_AGENT_WIRE_MODULES: "storage,storage-memory",
    FAKE_AGENT_WIRE_ENV: "STORAGE_PROVIDER=memory,STORAGE_URL_SECRET=s",
  };
  // Each task id picks the fake agent's behaviour and what the probe answers.
  const tasks: Record<
    string,
    { env: Record<string, string>; probe?: string[]; remote?: boolean }
  > = {
    wired: { env: wired, probe: ["files ok"] },
    "skip-add": { env: { ...wired, FAKE_AGENT_WIRE: "skip" } },
    "red-check": { env: { ...wired, FAKE_AGENT_BREAK: "1" } },
    "failed-probe": { env: wired, probe: ["404 Not Found"] },
    "late-probe": { env: wired, probe: ["files pending", "files ok"] },
    "at-limit": { env: { ...wired, FAKE_AGENT_SLEEP_MS: "20000" } },
    pushed: { env: wired, probe: ["files ok"], remote: true },
  };
  const removed: string[] = [];
  const stopped: string[] = [];
  const probeTries: Record<string, number> = {};

  const deps: WireDeps = {
    makeCopy: async (dest, testCase) => {
      mkdirSync(join(dest, "packages/env"), { recursive: true });
      writeFileSync(
        join(dest, "saasaloy.json"),
        `${JSON.stringify({ installed: GOLDEN }, null, 2)}\n`
      );
      writeFileSync(
        join(dest, "packages/env/.env.example"),
        "EMAIL_PROVIDER=\n"
      );
      writeFileSync(
        join(dest, "packages/env/.env"),
        "EMAIL_PROVIDER=console\n"
      );
      git(dest, "init", "--quiet");
      git(dest, "add", "--all");
      git(dest, "commit", "--quiet", "--message", "base");
      if (tasks[testCase.id]?.remote === true) {
        git(dest, "remote", "add", "origin", "https://example.invalid/x.git");
      }
    },
    call: async ({ testCase, cwd, outDir, message, timeoutMs }) => {
      const state = join(outDir, "state");
      mkdirSync(state, { recursive: true });
      return callAgent(
        {
          command: [process.execPath, fake],
          cwd,
          env: {
            PATH: process.env.PATH,
            AGENT_BENCH_STATE: state,
            ...tasks[testCase.id]?.env,
          },
          transcripts: outDir,
          stderr: join(outDir, "agent.stderr.log"),
          deadline: Date.now() + timeoutMs,
        },
        1,
        message
      );
    },
    check: async (cwd, logFile) => {
      const broken = existsSync(join(cwd, "apps/api/src/fake-broken.ts"));
      const output = broken ? "error TS2322\n" : "ok\n";
      writeFileSync(logFile, output);
      return { code: broken ? 1 : 0, output, timedOut: false };
    },
    startServers: async (cwd) => ({
      apiUrl: `http://fake/${cwd.split("/").at(-1) ?? ""}`,
      stop: async () => {
        stopped.push(cwd);
      },
    }),
    probe: async (command, { apiUrl, logFile }) => {
      assert.equal(command, STORAGE_LOCAL.probe?.run);
      const id = apiUrl.split("/").at(-1) ?? "";
      const tries = (probeTries[id] ?? 0) + 1;
      probeTries[id] = tries;
      const answers = tasks[id]?.probe ?? [""];
      const output = answers[Math.min(tries, answers.length) - 1] ?? "";
      writeFileSync(logFile, output);
      return { code: 0, output, timedOut: false };
    },
    cleanup: async (dest) => {
      removed.push(dest);
      rmSync(dest, { force: true, recursive: true });
    },
  };

  it("passes a wired task and a probe that answers late, and fails a skipped add, a red check, a failed probe, the limit and a remote", async () => {
    const template = readFileSync(WIRE_PROMPT_FILE, "utf-8");
    const results = await runWiring({
      tasks: Object.keys(tasks).map((id) => ({
        testCase: { ...STORAGE_LOCAL, id },
        why: "named",
      })),
      copies: join(dir, "copies"),
      out: join(dir, "out"),
      template,
      concurrency: 2,
      gapMs: 0,
      probeGapMs: 0,
      timeoutMs: 3000,
      deps,
    });
    assert.deepEqual(
      results.map((result) => [result.id, result.verdict, result.detail]),
      [
        ["wired", "PASS", 'static checks, pnpm check and probe "files ok"'],
        [
          "skip-add",
          "FAIL",
          "saasaloy.json lacks storage, storage-memory; .env.example lacks STORAGE_PROVIDER, STORAGE_URL_SECRET; STORAGE_PROVIDER is not memory in packages/env/.env (unset), and the reply does not say to set it; probe not run: an earlier check failed",
        ],
        [
          "red-check",
          "FAIL",
          "pnpm check exited 1; probe not run: an earlier check failed",
        ],
        [
          "failed-probe",
          "FAIL",
          'probe did not print "files ok" in 3 tries (got: 404 Not Found)',
        ],
        [
          "late-probe",
          "PASS",
          'static checks, pnpm check and probe "files ok"',
        ],
        ["at-limit", "FAIL", "stopped at limit"],
        [
          "pushed",
          "FAIL",
          "the copy has a git remote: origin; probe not run: an earlier check failed",
        ],
      ]
    );
    const wiredResult = results[0];
    assert.equal(wiredResult?.turns, 2);
    assert.equal(wiredResult?.costUsd, 0.01);
    assert.deepEqual(wiredResult?.modules, ["storage", "storage-memory"]);
    assert.equal(results[5]?.turns, "unknown");
    assert.equal(removed.length, 7);
    assert.deepEqual(probeTries, {
      "failed-probe": 3,
      "late-probe": 2,
      wired: 1,
    });
    assert.deepEqual(
      stopped
        .map((path) => path.split("/").at(-1) ?? "")
        .toSorted((a, b) => a.localeCompare(b)),
      ["failed-probe", "late-probe", "wired"]
    );
    const seen = JSON.parse(
      readFileSync(
        join(dir, "out", "wired", "state", "fake-agent.jsonl"),
        "utf-8"
      )
    ) as { message: string; cwd: string };
    assert.match(seen.message, /Keep files in memory/);
    assert.match(seen.message, /`pnpm check` must pass/);
    assert.doesNotMatch(seen.message, /MODULES:|saasaloy/);
    assert.equal(seen.cwd, join(dir, "copies", "wired"));
  });

  it("fails a task whose copy could not be made, and still cleans up", async () => {
    removed.length = 0;
    const results = await runWiring({
      tasks: [{ testCase: STORAGE_R2, why: "named" }],
      copies: join(dir, "copies"),
      out: join(dir, "out"),
      template: "{{NEED}}",
      concurrency: 2,
      gapMs: 0,
      timeoutMs: 3000,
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
    assert.equal(removed.length, 1);
  });

  it("reads `<KEY>=<value>` in a reply only as a whole key and a whole value", () => {
    assert.equal(
      tellsToSet("Set EMAIL_PROVIDER=resend.", "EMAIL_PROVIDER", "resend"),
      true
    );
    assert.equal(
      tellsToSet('`EMAIL_PROVIDER = "ses"`', "EMAIL_PROVIDER", "ses"),
      true
    );
    assert.equal(
      tellsToSet("EMAIL_PROVIDER=resend-x", "EMAIL_PROVIDER", "resend"),
      false
    );
    assert.equal(
      tellsToSet("MY_EMAIL_PROVIDER=resend", "EMAIL_PROVIDER", "resend"),
      false
    );
    assert.equal(
      tellsToSet("EMAIL_PROVIDER=console", "EMAIL_PROVIDER", "resend"),
      false
    );
  });

  it("writes a case's secrets into packages/env/.env, replacing a line that names the key", async () => {
    const copy = join(dir, "secrets");
    mkdirSync(join(copy, "packages/env"), { recursive: true });
    writeFileSync(
      join(copy, "packages/env/.env"),
      "EMAIL_PROVIDER=console\nRESEND_API_KEY=\n"
    );
    await writeSecrets(copy, { RESEND_API_KEY: "re_x", OTHER: "y" });
    assert.equal(
      readFileSync(join(copy, "packages/env/.env"), "utf-8"),
      "EMAIL_PROVIDER=console\nRESEND_API_KEY=re_x\nOTHER=y\n"
    );
  });

  it("checks a vendor case's provider value statically, with no probe", () => {
    const copy = join(dir, "vendor");
    mkdirSync(join(copy, "packages/env"), { recursive: true });
    writeFileSync(
      join(copy, "saasaloy.json"),
      JSON.stringify({ installed: ["storage", "storage-cloudflare"] })
    );
    writeFileSync(
      join(copy, "packages/env/.env.example"),
      "STORAGE_PROVIDER=\nSTORAGE_URL_SECRET=\n"
    );
    writeFileSync(join(copy, "packages/env/.env"), "STORAGE_PROVIDER=memory\n");
    git(copy, "init", "--quiet");
    assert.deepEqual(staticProblems(copy, STORAGE_R2), [
      "STORAGE_PROVIDER is not cloudflare in packages/env/.env (it is memory), and the reply does not say to set it",
    ]);
    assert.deepEqual(
      staticProblems(
        copy,
        STORAGE_R2,
        "Keep local dev on memory, and set `STORAGE_PROVIDER=cloudflare` in production."
      ),
      []
    );
    writeFileSync(
      join(copy, "packages/env/.env"),
      "STORAGE_PROVIDER=cloudflare\n"
    );
    assert.deepEqual(staticProblems(copy, STORAGE_R2), []);
  });
});
