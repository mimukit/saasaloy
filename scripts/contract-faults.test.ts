// Proves that each shared case of each provider contract suite can fail (#245). A suite is
// worth what its cases refuse, and a case that passes for every provider looks the same as
// one that works.
//
// `packages/cli/test/contracts/` runs each suite once on a correct provider and once for each
// planted fault. This reads the report of that run:
//
// - every case passes on the correct provider;
// - each fault fails the case it names;
// - each case of a suite has a fault, or a reason in `NO_FAULT`.
//
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../packages/cli", import.meta.url));

/** Cases no provider can break, because the core answers them alone. */
const NO_FAULT = new Set([
  "refuses a rate limit instead of allowing every call",
]);

interface Case {
  /** `good`, or the case title a fault names. */
  fault: string | undefined;
  /** What tells two faults for one case apart. */
  label: string | undefined;
  suite: string;
  title: string;
  status: string;
}

function readReport(path: string): Case[] {
  const report = JSON.parse(readFileSync(path, "utf-8")) as {
    testResults: {
      message?: string;
      assertionResults: {
        ancestorTitles: string[];
        status: string;
        title: string;
      }[];
    }[];
  };
  return report.testResults.flatMap(({ assertionResults, message }) => {
    assert.ok(assertionResults.length > 0, `no case ran: ${message ?? ""}`);
    return assertionResults.map(({ ancestorTitles, status, title }) => {
      const [kind = "", suite = "", fault, label] = (
        ancestorTitles[0] ?? ""
      ).split(" | ");
      assert.ok(kind === "good" || fault !== undefined, ancestorTitles[0]);
      return { fault, label, status, suite, title };
    });
  });
}

describe("the provider contract suites", () => {
  let cases: Case[] = [];

  before(() => {
    const dir = mkdtempSync(join(tmpdir(), "contract-faults-"));
    try {
      const report = join(dir, "report.json");
      const run = spawnSync(
        "pnpm",
        [
          "exec",
          "vitest",
          "run",
          "--config",
          "vitest.faults.config.ts",
          "--reporter=json",
          `--outputFile=${report}`,
        ],
        { cwd: CLI, encoding: "utf-8" }
      );
      assert.equal(run.status, 1, `the faults did not run:\n${run.stderr}`);
      cases = readReport(report);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("pass on a correct provider", () => {
    const good = cases.filter(({ fault }) => fault === undefined);
    assert.ok(good.length > 60, `found only ${String(good.length)} cases`);
    assert.deepEqual(
      good.filter(({ status }) => status === "failed"),
      []
    );
  });

  it("fail for the fault planted against each case", () => {
    const nameOf = ({ fault = "", label = "", suite }: Case) =>
      `${suite} | ${fault} | ${label}`;
    const ran = cases.filter(({ fault }) => fault !== undefined);
    const planted = new Set(ran.map(nameOf));
    assert.ok(planted.size > 60, `found only ${String(planted.size)} faults`);
    const caught = new Set(
      ran
        .filter(
          ({ fault = "", status, title }) =>
            status === "failed" && title.startsWith(fault)
        )
        .map(nameOf)
    );
    const missed = [...planted].filter((name) => !caught.has(name));
    assert.deepEqual(missed, []);
  });

  it("have a fault for each case", () => {
    const faults = cases.flatMap(({ fault, suite }) =>
      fault === undefined ? [] : [{ fault, suite }]
    );
    const unproven = cases
      .filter(
        ({ fault, status, suite, title }) =>
          fault === undefined &&
          status !== "skipped" &&
          status !== "pending" &&
          !NO_FAULT.has(title) &&
          !faults.some(
            (item) => item.suite === suite && title.startsWith(item.fault)
          )
      )
      .map(({ suite, title }) => `${suite} | ${title}`);
    assert.deepEqual(unproven, []);
  });
});
