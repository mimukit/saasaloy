// The spine stage with a scripted `deps.call` and a stub scorer: every end of the
// interview, the records it writes and the outcome `--release` reads, with no agent, no
// CLI build and no server. Run with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";

import {
  parseSpineBlock,
  REPORT_DIR,
  REPORT_NAME,
  splitBlocks,
} from "../bench-gate.ts";
import type { Agent, AgentOutput } from "./agent-call.ts";
import type { RunRecord } from "./harness.ts";
import { formatTable, MVP_BAR } from "./score.ts";
import type { InterviewRecord, LineResult } from "./score.ts";
import { MAX_CALLS, runSpineStage } from "./spine.ts";
import type { SpineDeps } from "./spine.ts";

const root = resolve(import.meta.dirname, "../..");
const TOOLS = { bin: "/tools/bin", registry: "/tools/registry" };
const folders: string[] = [];
after(() => {
  for (const folder of folders) {
    rmSync(folder, { recursive: true, force: true });
  }
});

/** One call's stdout as Claude Code's `stream-json` ends it. */
function said(reply: string): AgentOutput {
  return {
    code: 0,
    stdout: `${JSON.stringify({ type: "result", result: reply, num_turns: 2, total_cost_usd: 0.01 })}\n`,
    timedOut: false,
  };
}

const PASSING: LineResult[] = MVP_BAR.map((line) => ({
  id: line.id,
  verdict: "PASS",
  detail: "ok",
}));

interface Seen {
  turn: number;
  message: string;
  agent: Agent;
}

/** Runs the stage in a fresh runs folder, with `reply` playing the agent. */
async function spine(
  reply: (turn: number) => AgentOutput,
  options: {
    results?: readonly LineResult[];
    report?: string;
    strays?: number[];
    tools?: boolean;
  } = {}
) {
  const runs = mkdtempSync(join(tmpdir(), "agent-bench-spine-"));
  folders.push(runs);
  const seen: Seen[] = [];
  const headers: string[] = [];
  const installed: string[] = [];
  let sweeps = 0;
  const results = options.results ?? PASSING;
  const deps: SpineDeps = {
    installTools: (dir) => {
      installed.push(dir);
      return TOOLS;
    },
    freeBlock: () => Promise.resolve(777),
    call: (agent, turn, message) => {
      seen.push({ turn, message, agent });
      return Promise.resolve(reply(turn));
    },
    score: (_runDir, header) => {
      headers.push(header);
      return Promise.resolve({
        report: options.report ?? `${header}\n\n${formatTable([...results])}`,
        results,
      });
    },
    killStrays: () => {
      sweeps += 1;
      return Promise.resolve(sweeps === 2 ? (options.strays ?? []) : []);
    },
    stopOnSignal: () => {},
  };
  const outcome = await runSpineStage({
    command: ["fake-agent"],
    runs,
    brief: "shelfnote",
    ...(options.tools === false ? {} : { tools: TOOLS }),
    deps,
  });
  const runId = readdirSync(runs).find((name) => !name.endsWith(".out")) ?? "";
  const outDir = join(runs, `${runId}.out`);
  const read = (name: string): unknown =>
    JSON.parse(readFileSync(join(outDir, name), "utf-8"));
  return {
    outcome,
    seen,
    headers,
    installed,
    runDir: join(runs, runId),
    outDir,
    run: read("run.json") as RunRecord,
    interview: read("interview.json") as InterviewRecord,
  };
}

describe("runSpineStage ends the interview", () => {
  it("when a call times out", async () => {
    const { run, seen } = await spine(() => ({
      code: null,
      stdout: "",
      timedOut: true,
    }));
    assert.equal(run.end, "the agent timed out");
    assert.equal(seen.length, 1);
  });

  it("when a call exits non-zero, and names the call", async () => {
    const { run, seen } = await spine((turn) =>
      turn === 2
        ? { code: 1, stdout: "", timedOut: false }
        : said("**1. What is the product called?**")
    );
    assert.equal(run.end, "the agent exited 1 on call 2");
    assert.equal(seen.length, 2);
  });

  it("when the build call after the read-back exits 0", async () => {
    const { run, seen, interview } = await spine((turn) =>
      said(
        turn === 1
          ? "**1. What is the product called?**"
          : turn === 2
            ? "Here is what I will build. Build it?"
            : "The build is done."
      )
    );
    assert.equal(run.end, "the build call exited 0 after the read-back");
    assert.deepEqual(
      seen.map((call) => call.message),
      [
        readFileSync(join(import.meta.dirname, "opening.md"), "utf-8").trim(),
        "1. Shelfnote",
        "a",
      ]
    );
    assert.deepEqual(
      interview.exchanges.map((exchange) => exchange.kind),
      ["opening", "answers", "read-back"]
    );
    assert.equal(interview.end, run.end);
  });

  it("when the scripted owner stops", async () => {
    const { run, seen } = await spine(() => said("I made a start."));
    assert.equal(
      run.end,
      "the agent ended its turn with no question and no read-back"
    );
    assert.equal(seen.length, 1);
  });

  it("at MAX_CALLS calls with no end", async () => {
    // A numbered question, then two follow-ups, keeps the owner answering for 40 calls.
    const { run, seen } = await spine((turn) =>
      said(
        (turn - 1) % 3 === 0
          ? `**${String((turn - 1) / 3 + 1)}. Next question?**`
          : "Anything else you want to add?"
      )
    );
    assert.equal(seen.length, MAX_CALLS);
    assert.equal(run.end, `${String(MAX_CALLS)} agent calls with no end`);
  });
});

describe("runSpineStage records the run", () => {
  it("runs every call in one session, in the run folder, on its block", async () => {
    const { seen, runDir } = await spine((turn) =>
      said(turn === 1 ? "**1. Name?**" : "Done.")
    );
    const sessions = new Set(
      seen.map((call) => call.agent.env.AGENT_BENCH_SESSION)
    );
    assert.equal(sessions.size, 1);
    for (const { agent } of seen) {
      assert.equal(agent.cwd, runDir);
      assert.equal(agent.env.DEV_PORTS_BLOCK, "777");
      assert.equal(agent.env.SAASALOY_REGISTRY_DIR, TOOLS.registry);
      assert.equal(agent.env.PATH?.split(":")[0], TOOLS.bin);
      assert.equal(agent.env.GITHUB_TOKEN, undefined);
    }
  });

  it("sums the turns and the cost into run.json and the score header", async () => {
    const { run, headers, outcome } = await spine((turn) =>
      said(turn === 1 ? "**1. Name?**" : "Done.")
    );
    assert.equal(run.mode, "interview");
    assert.equal(run.calls.length, 2);
    assert.equal(run.answers, 1);
    assert.equal(run.turns, 4);
    assert.equal(run.costUsd, 0.02);
    assert.equal(outcome.costUsd, 0.02);
    assert.match(headers[0] ?? "", /^Brief: shelfnote$/m);
    assert.match(headers[0] ?? "", /^Turns: 4 over 2 agent calls$/m);
    assert.match(headers[0] ?? "", /^Cost: \$0\.02/m);
  });

  it("records the turns and the cost as unknown when a call reports none", async () => {
    const { run, outcome, headers } = await spine(() => ({
      code: 0,
      stdout: "I made a start.",
      timedOut: false,
    }));
    assert.equal(run.turns, "unknown");
    assert.equal(run.costUsd, "unknown");
    assert.equal(outcome.costUsd, "unknown");
    assert.match(headers[0] ?? "", /^Turns: unknown/m);
  });

  it("installs the tools only when the caller passes none", async () => {
    const own = await spine(() => said("Done."), { tools: false });
    assert.deepEqual(own.installed, [join(own.outDir, "tools")]);
    const shared = await spine(() => said("Done."));
    assert.deepEqual(shared.installed, []);
  });
});

describe("runSpineStage's outcome", () => {
  it("passes with no FAIL line", async () => {
    const { outcome, outDir } = await spine(() => said("Done."));
    assert.equal(outcome.code, 0);
    assert.equal(outcome.ran, "shelfnote, interview");
    assert.equal(outcome.result, "0 FAIL line(s)");
    assert.equal(outcome.reportFile, join(outDir, "score.md"));
  });

  it("fails with a failed bar line, and counts its row and its stop point", async () => {
    const results = PASSING.map((line) =>
      line.id === "entities"
        ? { ...line, verdict: "FAIL" as const, detail: "missing" }
        : line
    );
    const { outcome } = await spine(() => said("Done."), { results });
    assert.equal(outcome.code, 1);
    assert.equal(outcome.result, "2 FAIL line(s)");
    assert.equal(
      outcome.result,
      `${String(parseSpineBlock("shelfnote", outcome.report).fails.length)} FAIL line(s)`
    );
  });

  it("exits 2 when a process outlives the score", async () => {
    const { outcome } = await spine(() => said("Done."), { strays: [4242] });
    assert.equal(outcome.code, 2);
  });
});

/** The scored lines of a recorded spine block, read back from its table rows. */
function recordedResults(text: string): LineResult[] {
  return text.split("\n").flatMap((line): LineResult[] => {
    const cells = line.split("|").map((cell) => cell.trim());
    const bar = MVP_BAR[Number(cells[1]) - 1];
    const verdict = cells[3];
    if (
      bar === undefined ||
      cells[2] !== bar.text ||
      (verdict !== "PASS" && verdict !== "FAIL" && verdict !== "N/A")
    ) {
      return [];
    }
    return [{ id: bar.id, verdict, detail: cells[4] ?? "" }];
  });
}

describe("a recorded spine report", () => {
  const blocks = readdirSync(join(root, REPORT_DIR))
    .filter((file) => REPORT_NAME.test(file))
    .flatMap((file) =>
      splitBlocks(readFileSync(join(root, REPORT_DIR, file), "utf-8"))
        .filter((block) => block.kind === "spine")
        .map((block) => ({ file, brief: block.brief ?? "", text: block.text }))
    )
    .filter((block) => recordedResults(block.text).length === MVP_BAR.length);

  it("holds a spine block with a FAIL, so the check below counts something", () => {
    assert.ok(
      blocks.some(
        (block) => parseSpineBlock(block.brief, block.text).fails.length > 0
      )
    );
  });

  it("gives the same fail count through StageOutcome as parseSpineBlock", async () => {
    for (const block of blocks) {
      const { outcome } = await spine(() => said("Done."), {
        results: recordedResults(block.text),
        report: block.text,
      });
      assert.equal(
        outcome.result,
        `${String(parseSpineBlock(block.brief, block.text).fails.length)} FAIL line(s)`,
        `${block.file}: ${block.brief}`
      );
    }
  });
});
