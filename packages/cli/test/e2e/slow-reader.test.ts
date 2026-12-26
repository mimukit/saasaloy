import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertCliBuilt, repoModulesDir, runCli } from "../support/cli.js";

// `process.exit` drops what is still queued for a pipe, so a parent that got no CPU while
// the CLI ran lost the end of the report, the `Applied` line included, from an exit 0.
// CI hit that by chance. Here the parent stops reading on purpose.

/** Long enough for the run to print everything and reach its exit. */
const STALL_MS = 3000;

let workspace: string;

beforeAll(async () => {
  await assertCliBuilt();
  workspace = await mkdtemp(join(tmpdir(), "saasaloy-e2e-slow-"));
  const init = await runCli(["init", "slow-app", "--no-install", "--no-git"], {
    cwd: workspace,
  });
  if (init.code !== 0) {
    throw new Error(`exit ${init.code}\n${init.output}`);
  }
});

afterAll(async () => {
  await rm(workspace, { force: true, recursive: true });
});

describe("e2e — a reader that falls behind", () => {
  it("still gets the whole report", async () => {
    const pending = runCli(
      [
        "add",
        "admin",
        "teams",
        "--with",
        "database-postgres",
        "--diff",
        "--yes",
      ],
      {
        cwd: join(workspace, "slow-app"),
        env: { SAASALOY_REGISTRY_DIR: repoModulesDir() },
      }
    );
    // Blocks this process's event loop, so nothing reads the child's pipes meanwhile.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, STALL_MS);
    const run = await pending;

    expect(run.code).toBe(0);
    expect(run.stdout).toContain("diff only — nothing applied");
  });
});
