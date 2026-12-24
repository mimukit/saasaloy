import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startGithubFixture } from "../../test/support/github-fixture.js";
import type { GithubFixture } from "../../test/support/github-fixture.js";
import { BASE_MODULE } from "../lib/base.js";
import { pathExists } from "../lib/fs-utils.js";
import { emptyLock } from "../lib/lock.js";
import type { LockModule } from "../lib/lock.js";
import type { ModuleComparison } from "../lib/outdated.js";
import { GITHUB_API_ENV, REGISTRY_ENV } from "../lib/registry.js";
import { stripAnsi } from "../lib/tui.js";
import { readVersion } from "../version.js";
import { scaffoldProject } from "./init.js";
import {
  countDrift,
  describeDrift,
  parseArgs,
  renderComparisons,
  runOutdated,
} from "./outdated.js";
import { runJson } from "../../test/support/json-run.js";

/** The usage line the refusal quotes, kept here so a reworded flag list fails loudly. */
const USAGE_LINE = "saasaloy outdated [--check]";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

function comparison(
  over: Partial<ModuleComparison> & Pick<ModuleComparison, "name" | "status">
): ModuleComparison {
  return {
    source: "mimukit/saasaloy",
    ref: "main",
    current: SHA_A,
    latest: SHA_A,
    ...over,
  };
}

/** Every status `compareModules` can return, one row each. */
const ALL_STATUSES: ModuleComparison[] = [
  comparison({ name: "api", status: "current" }),
  comparison({ name: "email", status: "outdated", latest: SHA_B }),
  comparison({
    name: "auth",
    ref: SHA_A,
    status: "pinned",
    detail: "pinned at aaaaaaa — nothing to update",
  }),
  comparison({
    name: "subscription",
    source: "local",
    ref: "local",
    current: "local",
    latest: "local",
    status: "local",
    detail:
      "installed from a working copy — set SAASALOY_REGISTRY_DIR to update it",
  }),
  comparison({
    name: "teams",
    status: "unresolvable",
    detail: "fetch failed: ECONNREFUSED",
  }),
];

function rendered(comparisons: ModuleComparison[]): string {
  return stripAnsi(renderComparisons(comparisons).join("\n"));
}

/** Where a row's short current SHA starts — the alignment the table has to hold. */
function shaColumn(line: string): number {
  return line.indexOf("a".repeat(7));
}

/** `runOutdated` with stdout captured, so the clack rail can be read back. */
async function runCommand(
  args: string[]
): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  const originalWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk: string | Uint8Array) => {
    lines.push(stripAnsi(String(chunk)));
    return true;
  };
  try {
    return { code: await runOutdated(args), out: lines.join("") };
  } finally {
    process.stdout.write = originalWrite;
  }
}

describe(renderComparisons, () => {
  it("prints a header and one row per module", () => {
    const lines = rendered(ALL_STATUSES).split("\n");

    expect(lines[0]).toContain("MODULE");
    expect(lines[0]).toContain("STATUS");
    expect(lines[0]).toContain("CURRENT");
    expect(lines[0]).toContain("LATEST");

    for (const c of ALL_STATUSES) {
      expect(lines.filter((line) => line.startsWith(c.name))).toHaveLength(1);
    }
  });

  it("shortens a SHA to seven characters", () => {
    const out = rendered([
      comparison({ name: "email", status: "outdated", latest: SHA_B }),
    ]);

    expect(out).toContain("aaaaaaa");
    expect(out).toContain("bbbbbbb");
    expect(out).not.toContain(SHA_A);
  });

  it("shows the ref each module tracks", () => {
    expect(rendered(ALL_STATUSES)).toContain("main");
  });

  it("notes a local entry rather than pretending it was compared", () => {
    const out = rendered(ALL_STATUSES);

    expect(out).toContain("local");
    expect(out).toContain("installed from a working copy");
  });

  it("reports an unreachable source as a row with its reason", () => {
    const out = rendered(ALL_STATUSES);

    expect(out).toContain("unresolvable");
    expect(out).toContain("ECONNREFUSED");
  });

  it("carries the detail of a pinned module", () => {
    expect(rendered(ALL_STATUSES)).toContain("nothing to update");
  });

  it("aligns the columns, so every row's SHA starts in the same place", () => {
    const lines = rendered([
      comparison({ name: "a", status: "current" }),
      comparison({
        name: "a-very-long-module-name",
        status: "outdated",
        latest: SHA_B,
      }),
    ]).split("\n");

    expect(shaColumn(lines[1]!)).toBe(shaColumn(lines[2]!));
  });

  it("says so plainly when no module is installed", () => {
    expect(rendered([])).toContain("No modules installed");
  });

  it("renders an untracked base row with its hint (#120)", () => {
    const out = rendered([
      comparison({
        name: "base",
        source: "bundled template",
        ref: "template",
        current: "untracked",
        latest: "0.0.0 (abcdef0)",
        status: "untracked",
        detail:
          "not recorded — run `saasaloy update` to adopt the base at this CLI",
      }),
    ]);

    expect(out).toContain("untracked");
    expect(out).toContain("saasaloy update");
    expect(out).toContain("0.0.0 (abcdef0)");
  });
});

describe(countDrift, () => {
  it("counts only the outdated modules", () => {
    expect(countDrift(ALL_STATUSES)).toBe(1);
  });

  it("counts a pinned, local or unresolvable module as no drift", () => {
    expect(
      countDrift(ALL_STATUSES.filter((c) => c.status !== "outdated"))
    ).toBe(0);
  });

  it("is zero for an empty comparison", () => {
    expect(countDrift([])).toBe(0);
  });

  it("counts an outdated base, and never an untracked one (#120)", () => {
    const base = comparison({ name: "base", status: "outdated" });
    const untracked = comparison({ name: "base", status: "untracked" });

    expect(countDrift([base])).toBe(1);
    expect(countDrift([untracked])).toBe(0);
  });
});

describe(describeDrift, () => {
  it("names the base alone, the modules alone, or both", () => {
    const base = comparison({ name: "base", status: "outdated" });
    const email = comparison({ name: "email", status: "outdated" });

    expect(describeDrift([base])).toContain("The base template moved");
    expect(describeDrift([email])).toContain("1 module moved");
    expect(
      describeDrift([
        base,
        email,
        comparison({ name: "auth", status: "outdated" }),
      ])
    ).toContain("The base template and 2 modules moved");
  });
});

describe(parseArgs, () => {
  it("defaults to a report, not a gate", () => {
    expect(parseArgs([])).toStrictEqual({
      check: false,
      json: false,
      unknown: [],
    });
  });

  it("reads --check", () => {
    expect(parseArgs(["--check"]).check).toBeTruthy();
  });

  it("reports an unknown flag rather than ignoring it", () => {
    expect(parseArgs(["--checkk"]).unknown).toStrictEqual(["--checkk"]);
  });

  it("reports a stray positional", () => {
    expect(parseArgs(["email"]).unknown).toStrictEqual(["email"]);
  });

  it("does not treat --help as unknown", () => {
    expect(parseArgs(["--help"]).unknown).toStrictEqual([]);
  });
});

// Command-level behaviour, offline. Nothing here reaches GitHub: an entry pinned to a SHA
// needs no resolution, an entry the lock doesn't hold is unresolvable on the spot, and the
// drift case resolves against the local fixture server.
describe(runOutdated, () => {
  const ORIGINAL_CWD = process.cwd();
  let project: string;
  let fixture: GithubFixture | undefined;

  async function writeProject(
    installed: string[],
    modules: Record<string, LockModule>,
    base?: { cliVersion: string }
  ): Promise<void> {
    await writeFile(
      join(project, "saasaloy.json"),
      JSON.stringify({ aliases: { "@web": "apps/web" }, installed }),
      "utf-8"
    );
    await writeFile(
      join(project, "saasaloy-lock.json"),
      JSON.stringify({
        ...emptyLock(),
        modules,
        ...(base === undefined
          ? {}
          : {
              base: {
                cliVersion: base.cliVersion,
                name: "web",
                templateHash: "f".repeat(64),
              },
            }),
      }),
      "utf-8"
    );
  }

  /** A version 2 manifest with one base file, and the notes given. */
  async function writeManifest(pendingNotes: unknown[] = []): Promise<void> {
    await writeFile(join(project, "AGENTS.md"), "# base\n", "utf-8");
    await mkdir(join(project, ".saasaloy"), { recursive: true });
    await writeFile(
      join(project, ".saasaloy", "manifest.json"),
      JSON.stringify({
        doneNotes: [],
        files: {
          "AGENTS.md": {
            class: "merged",
            from: "AGENTS.md",
            hash: "a".repeat(64),
            module: "base",
            version: "0.0.0",
          },
        },
        pendingMerges: [],
        pendingNotes,
        version: 2,
      }),
      "utf-8"
    );
  }

  /**
   * A project whose lock says a third-party `widget` sits on `SHA_A` while its `main` now
   * points at `SHA_B`. The SHA comes from the local fixture server rather than the registry
   * override, so the drift is a real comparison result.
   */
  async function driftingProject(): Promise<void> {
    fixture = await startGithubFixture({
      owner: "acme",
      repo: "kit",
      sha: SHA_B,
    });
    process.env[GITHUB_API_ENV] = fixture.url;
    await writeProject(
      ["widget"],
      { widget: { source: "acme/kit", ref: "main", resolved: SHA_A } },
      { cliVersion: await readVersion() }
    );
  }

  beforeEach(async () => {
    project = await mkdtemp(join(tmpdir(), "saasaloy-outdated-"));
    process.chdir(project);
  });

  afterEach(async () => {
    process.chdir(ORIGINAL_CWD);
    delete process.env[REGISTRY_ENV];
    delete process.env[GITHUB_API_ENV];
    await fixture?.close();
    fixture = undefined;
    await rm(project, { recursive: true, force: true });
  });

  it("says no module is installed and exits 0", async () => {
    await writeProject([], {});
    const { code, out } = await runCommand([]);

    expect(code).toBe(0);
    expect(out).toContain("No modules installed");
  });

  // #120: the base row, by release (ADR 0062): the lock's `base.cliVersion` against the
  // running CLI's version. A project with no base record is news, not drift.
  describe("the base row", () => {
    it("reports an unrecorded base as untracked, exits 0, and writes nothing", async () => {
      await writeProject([], {});
      const { code, out } = await runCommand([]);

      expect(code).toBe(0);
      expect(out).toContain("untracked");
      expect(out).toContain("saasaloy update");
      await expect(pathExists(join(project, ".saasaloy"))).resolves.toBeFalsy();
    });

    it("does not fail --check on an untracked base", async () => {
      await writeProject([], {});

      await expect(runCommand(["--check"]).then((r) => r.code)).resolves.toBe(
        0
      );
    });

    it("reports a base at the running CLI's release as current", async () => {
      await writeProject([], {}, { cliVersion: await readVersion() });
      await writeManifest();
      const { code, out } = await runCommand([]);

      expect(code).toBe(0);
      expect(out).toContain("current");
      expect(out).toContain("Everything is up to date");
    });

    it("reports a base at another release as outdated, and gates --check on it", async () => {
      await writeProject([], {}, { cliVersion: "0.0.1" });
      await writeManifest();
      const report = await runCommand([]);

      expect(report.code).toBe(0);
      expect(report.out).toContain("outdated");
      expect(report.out).toContain("The base template moved");
      await expect(runCommand(["--check"]).then((r) => r.code)).resolves.toBe(
        2
      );
    });

    it("reports a version 1 project as outdated, because update converts it", async () => {
      await writeProject([], {}, { cliVersion: await readVersion() });
      await mkdir(join(project, ".saasaloy"), { recursive: true });
      await writeFile(
        join(project, ".saasaloy", "manifest.json"),
        JSON.stringify({ managed: {} }),
        "utf-8"
      );
      const { code, out } = await runCommand([]);

      expect(code).toBe(0);
      expect(out).toContain("version 1 project");
      expect(out).toContain("The base template moved");
    });

    // A default-registry module moves with the release (ADR 0062), so its row follows the
    // base record, not its own ref.
    it("moves a default-registry module with the base release", async () => {
      await writeProject(
        ["email"],
        {
          email: {
            source: "mimukit/saasaloy",
            ref: "v0.0.1",
            resolved: "v0.0.1",
          },
        },
        { cliVersion: "0.0.1" }
      );
      const { out } = await runCommand([]);

      expect(out).toContain("The base template and 1 module moved");
    });

    // #298 Phase 4. A note an applied `update` showed and nobody cleared is work waiting,
    // so the report lists it and `--check` fails on it like drift.
    describe("pending update notes (#298)", () => {
      async function withPendingNote(): Promise<void> {
        await writeProject([], {}, { cliVersion: await readVersion() });
        await writeManifest([
          {
            id: "base/0001-brand-css",
            title: "Move the web tokens",
            body: "## What you do\n",
          },
        ]);
      }

      it("lists a pending note and exits 0 on a bare run", async () => {
        await withPendingNote();
        const { code, out } = await runCommand([]);

        expect(code).toBe(0);
        expect(out).toContain("base/0001-brand-css");
        expect(out).toContain("Move the web tokens");
        expect(out).toContain("1 update note pending");
        expect(out).not.toContain("Everything is up to date");
      });

      it("exits 2 under --check while a note is pending", async () => {
        await withPendingNote();

        await expect(runCommand(["--check"]).then((r) => r.code)).resolves.toBe(
          2
        );
      });

      it("carries the pending notes in --json", async () => {
        await withPendingNote();
        const { code, doc } = await runJson(runOutdated, ["--json"]);

        expect(code).toBe(0);
        expect(doc).toMatchObject({
          drift: 0,
          pendingNotes: [
            { id: "base/0001-brand-css", title: "Move the web tokens" },
          ],
          schemaVersion: 1,
        });
      });

      it("prints an empty list in --json when nothing is pending", async () => {
        await writeProject([], {}, { cliVersion: await readVersion() });
        await writeManifest();
        const { doc } = await runJson(runOutdated, ["--json"]);

        expect(doc.pendingNotes).toStrictEqual([]);
      });
    });
  });

  // Plan 0116: `outdated` lists each file written once whose upstream render changed.
  it("lists a file written once that upstream changed, and does not gate --check on it", async () => {
    await scaffoldProject({
      projectName: "demo",
      target: project,
      testingMode: "off",
    });
    const file = join(project, ".saasaloy", "manifest.json");
    const manifest = JSON.parse(await readFile(file, "utf-8")) as {
      files: Record<string, { hash: string }>;
    };
    const readme = manifest.files["README.md"];
    if (readme) {
      readme.hash = "0".repeat(64);
    }
    await writeFile(file, JSON.stringify(manifest), "utf-8");

    const { code, doc } = await runJson(runOutdated, ["--check", "--json"]);

    expect(code).toBe(0);
    expect(doc.onceChanged).toStrictEqual(["README.md"]);
  });

  it("exits 0 when every module is settled", async () => {
    await writeProject(["auth"], {
      auth: { source: "acme/kit", ref: SHA_A, resolved: SHA_A },
    });
    const { code, out } = await runCommand([]);

    expect(code).toBe(0);
    expect(out).toContain("pinned");
    // No base record here, so the closing line reports the modules and names the gap.
    expect(out).toContain("up to date");
    expect(out).toContain("base is untracked");
  });

  it("exits 0 with --check when nothing moved", async () => {
    await writeProject(["auth"], {
      auth: { source: "acme/kit", ref: SHA_A, resolved: SHA_A },
    });

    await expect(runCommand(["--check"]).then((r) => r.code)).resolves.toBe(0);
  });

  it("tables a module with no lock entry as unresolvable, and still exits 0", async () => {
    await writeProject(["ghost"], {});
    const { code, out } = await runCommand([]);

    expect(code).toBe(0);
    expect(out).toContain("unresolvable");
    expect(out).toContain("no lock entry");
  });

  it("does not fail --check on an unresolvable module — a blip is not drift", async () => {
    await writeProject(["ghost"], {});

    await expect(runCommand(["--check"]).then((r) => r.code)).resolves.toBe(0);
  });

  it("exits 0 on drift by default, and names the fix", async () => {
    await driftingProject();
    const { code, out } = await runCommand([]);

    expect(code).toBe(0);
    expect(out).toContain("outdated");
    expect(out).toContain("1 module moved");
    expect(out).toContain("saasaloy update");
  });

  it("exits 2 with --check once anything has moved", async () => {
    await driftingProject();

    await expect(runCommand(["--check"]).then((r) => r.code)).resolves.toBe(2);
  });

  // Regression, review B1: a working copy has no commit to compare against, so every
  // module under SAASALOY_REGISTRY_DIR reads as local, never as drift.
  describe(`with ${REGISTRY_ENV} set`, () => {
    beforeEach(async () => {
      process.env[REGISTRY_ENV] = project;
      await writeProject(["email"], {
        email: { source: "mimukit/saasaloy", ref: "main", resolved: SHA_A },
      });
    });

    it("reads every module as local, not as drift", async () => {
      const { code, out } = await runCommand([]);

      const row = out
        .split("\n")
        .find((line) => line.includes("email"))
        ?.trim();

      expect(code).toBe(0);
      expect(row).toContain("local");
      // The banner says "saasaloy outdated", so the status is read off the row itself.
      expect(row).not.toContain("outdated");
      expect(out).not.toContain("moved");
      expect(out).toContain("Nothing to compare");
    });

    it("exits 0 with --check — an override is not drift", async () => {
      await expect(runCommand(["--check"]).then((r) => r.code)).resolves.toBe(
        0
      );
    });
  });

  // `--json` (#223): the rows as data, the exit code unchanged.
  describe("--json", () => {
    it("prints the base row, the module rows and the drift count", async () => {
      await driftingProject();

      const { code, doc, err } = await runJson(runOutdated, ["--json"]);

      expect(code).toBe(0);
      expect(doc).toMatchObject({
        base: { name: BASE_MODULE },
        drift: 1,
        modules: [
          {
            current: SHA_A,
            latest: SHA_B,
            name: "widget",
            status: "outdated",
          },
        ],
        schemaVersion: 1,
      });
      expect(err).toContain("moved");
    });

    it("keeps --check's exit 2 on drift, with the rows still on stdout", async () => {
      await driftingProject();

      const { code, doc } = await runJson(runOutdated, ["--check", "--json"]);

      expect(code).toBe(2);
      expect(doc.drift).toBe(1);
      expect(doc).not.toHaveProperty("error");
    });

    it("prints an error document outside a project", async () => {
      const { code, doc } = await runJson(runOutdated, ["--json"]);

      expect(code).not.toBe(0);
      expect(doc).toMatchObject({ error: { exitCode: code } });
    });
  });

  it("refuses an unknown flag", async () => {
    await writeProject([], {});
    const { code, out } = await runCommand(["--checkk"]);

    expect(code).toBe(2);
    expect(out).toContain("--checkk");
    expect(out).toContain(USAGE_LINE);
  });
});
