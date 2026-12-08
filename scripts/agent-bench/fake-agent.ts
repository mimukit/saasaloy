// A fake agent command for the harness test (issue #347). It plays the agent's side of
// the agent command contract in `agents/claude.ts` with no model: it asks questions 1 to
// 14 in batches, shows the read-back, and on the answer `a` writes a tiny project and
// ends its turn. Each call prints a Claude Code style `result` event, except the read-back
// call when FAKE_AGENT_PLAIN is set, which prints plain text so the harness must record
// the turns and the cost as unknown.
//
// It records what it saw in `$AGENT_BENCH_STATE/fake-agent.jsonl`, so the test can check
// the turn numbers, the session, the stdin and the environment the harness passed.
//
// It also plays the second agent of the agent-use line (issue #348): a message that asks
// for a `READ BACK:` line gets one Bash call that sends an MCP `tools/call`, and the reply
// `READ BACK: fake_1`. It contacts nothing. FAKE_AGENT_EXIT makes that call exit with
// the given code.
//
// It also answers a selection prompt (issue #431), one that asks for a `MODULES:` line:
// the reply is FAKE_AGENT_SELECT, or a `none` answer without it, and FAKE_AGENT_TOUCH=1
// makes it write `fake-touch.txt` in its folder first, as an agent that edits would.
//
// It also plays a wiring task (issue #431) when FAKE_AGENT_WIRE is set: `add` runs
// `saasaloy add` for FAKE_AGENT_WIRE_MODULES, `edit` writes those modules into
// `saasaloy.json` and the keys into `packages/env/.env.example`, and `skip` adds nothing.
// For `add` and `edit`, FAKE_AGENT_WIRE_ENV (`KEY=value,KEY=`) goes into
// `packages/env/.env`, and `add` then runs `pnpm env:setup`. FAKE_AGENT_BREAK=1 writes a
// type error into `apps/api/src`, and FAKE_AGENT_SLEEP_MS makes it wait first, so a test
// can reach a task's limit.

import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const chunks: Buffer[] = [];
for await (const chunk of process.stdin) {
  chunks.push(chunk as Buffer);
}
const message = Buffer.concat(chunks).toString("utf-8");
const turn = Number(process.env.AGENT_BENCH_TURN);
const state = process.env.AGENT_BENCH_STATE ?? ".";

appendFileSync(
  join(state, "fake-agent.jsonl"),
  `${JSON.stringify({
    turn,
    session: process.env.AGENT_BENCH_SESSION,
    message,
    cwd: process.cwd(),
    empty: readdirSync(process.cwd()).length === 0,
    block: process.env.DEV_PORTS_BLOCK,
    registry: process.env.SAASALOY_REGISTRY_DIR,
    path: process.env.PATH,
    githubToken: process.env.GITHUB_TOKEN ?? null,
  })}\n`
);

const QUESTIONS: Record<number, string> = {
  1: "**1. What is the product called?**",
  2: "**2. Which language?**\n\n**3. Who pays?**",
  3: "**4. What goes wrong?**\n**5. What do they use now?**\n**6. What is different?**",
  4: "**7. Proof?**\n**8. Tone?**",
  5: "Can you be more specific about the tone?",
  6: "**9. Pricing?**\n**10. Where does sign up go?**",
  7: "**11. These are the entities I would build.**",
  8: "**12. Which order?**\n**13. Which capabilities?**",
  9: "**14. Put the finished build on a preview address?**",
  10: "Here is everything.\n\n**Build it?**\na. Yes\nb. Ask me\nc. Change",
};

function result(reply: string): string {
  return JSON.stringify({
    type: "result",
    subtype: "success",
    result: reply,
    num_turns: 2,
    total_cost_usd: 0.01,
  });
}

if (message.includes("MODULES:")) {
  if (process.env.FAKE_AGENT_TOUCH === "1") {
    writeFileSync(join(process.cwd(), "fake-touch.txt"), "touched\n");
  }
  console.log(
    result(
      `I read the project.\n\n${process.env.FAKE_AGENT_SELECT ?? "MODULES: none\nENV: none"}`
    )
  );
} else if (process.env.FAKE_AGENT_WIRE !== undefined) {
  await new Promise((done) => {
    setTimeout(done, Number(process.env.FAKE_AGENT_SLEEP_MS ?? "0"));
  });
  wire(process.env.FAKE_AGENT_WIRE);
  console.log(result("I built it, and `pnpm check` passes."));
} else if (message.includes("READ BACK")) {
  console.log(
    JSON.stringify({
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            name: "Bash",
            input: {
              command: `curl -s -X POST <api>/mcp -d '{"jsonrpc":"2.0","id":1,"method":"tools/call"}'`,
            },
          },
        ],
      },
    })
  );
  console.log(
    result("I created one item and read it back.\n\nREAD BACK: fake_1")
  );
  process.exit(Number(process.env.FAKE_AGENT_EXIT ?? "0"));
} else if (turn <= 10) {
  console.log(
    JSON.stringify({
      type: "assistant",
      message: { content: [{ type: "text", text: "thinking" }] },
    })
  );
  console.log(result(QUESTIONS[turn] ?? ""));
} else {
  const project = join(process.cwd(), "fake");
  mkdirSync(join(project, "docs"), { recursive: true });
  writeFileSync(join(project, "saasaloy.json"), "{}\n");
  writeFileSync(
    join(project, "docs/product-brief.md"),
    "---\nautonomy: afk\ndeploy: none\n---\n# Product brief\n"
  );
  const reply =
    "Starting the build now.\n\nThe build is done. See docs/build-log.md.";
  console.log(process.env.FAKE_AGENT_PLAIN ? reply : result(reply));
}

function listOf(text: string | undefined): string[] {
  return (text ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function wire(mode: string): void {
  const cwd = process.cwd();
  const modules = listOf(process.env.FAKE_AGENT_WIRE_MODULES);
  const env = listOf(process.env.FAKE_AGENT_WIRE_ENV);
  const envDir = join(cwd, "packages/env");
  if (mode === "add") {
    const added = spawnSync("saasaloy", ["add", ...modules, "--yes"], {
      cwd,
      stdio: ["ignore", 2, 2],
    });
    if (added.status !== 0) {
      process.exit(1);
    }
  } else if (mode === "edit") {
    const manifest = join(cwd, "saasaloy.json");
    const parsed = JSON.parse(readFileSync(manifest, "utf-8")) as {
      installed?: string[];
    };
    parsed.installed = [...(parsed.installed ?? []), ...modules];
    writeFileSync(manifest, `${JSON.stringify(parsed, null, 2)}\n`);
    mkdirSync(envDir, { recursive: true });
    appendFileSync(
      join(envDir, ".env.example"),
      env.map((pair) => `${pair.split("=")[0] ?? ""}=\n`).join("")
    );
  }
  if (mode === "add" || mode === "edit") {
    mkdirSync(envDir, { recursive: true });
    appendFileSync(
      join(envDir, ".env"),
      env.map((pair) => `${pair}\n`).join("")
    );
  }
  if (mode === "add") {
    spawnSync("pnpm", ["env:setup"], { cwd, stdio: ["ignore", 2, 2] });
  }
  if (process.env.FAKE_AGENT_BREAK === "1") {
    const src = join(cwd, "apps/api/src");
    mkdirSync(src, { recursive: true });
    writeFileSync(
      join(src, "fake-broken.ts"),
      'export const broken: number = "not a number";\n'
    );
  }
}
