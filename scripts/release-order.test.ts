// Checks that a CLI release never publishes from this box, and that the publish waits for a
// tag on GitHub and an approval (ADR 0064, which amends ADR 0062). The CLI reads the default
// registry at the tag of its own version, so a version on npm whose tag is not yet on
// GitHub refuses every `add`.
//
// The first half runs release-it itself, in dry-run mode, in a throwaway git repository with
// a local remote, and reads the commands it would run. The fixture config is the real
// `packages/cli/.release-it.js` with only the parts that need a real repository swapped
// out (the GitHub Release, the preflight hook, the npm registry checks), so a config that
// turns the npm publish back on, or adds a plugin that publishes, fails here.
//
// The second half parses `.github/workflows/publish.yml` and checks that it starts only on
// a `v*` tag push or a dispatch that it refuses at any other ref, and that its publish job
// runs only in the `npm` environment, the one the trusted publisher names. The third half
// parses `.github/workflows/release.yml` (ADR 0073, ADR 0080) and checks that only its
// approved job in the `release` environment can push or read the Cloudflare token, that it
// never mints an OIDC token, that one release job runs at a time without holding back a
// new preflight, and that it hands the publish to `publish.yml` only after release-it ran.
// Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CLI = join(ROOT, "packages", "cli");
const RELEASE_IT = join(
  CLI,
  "node_modules",
  "release-it",
  "bin",
  "release-it.js"
);
const PUBLISH_WORKFLOW = join(ROOT, ".github", "workflows", "publish.yml");
const RELEASE_WORKFLOW = join(ROOT, ".github", "workflows", "release.yml");

/**
 * The lines of a dry run that bump, commit, tag, push or publish, in the order they ran.
 * release-it 21.3 checks the remote with `git push --dry-run` before it starts, which
 * writes nothing, so a `--dry-run` command is not a step.
 */
function releaseSteps(output: string): string[] {
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter(
      (line) =>
        /^[!$] (?:git (?:commit|tag|push)|npm (?:version|publish))\b/.test(
          line
        ) && !line.includes(" --dry-run")
    )
    .map((line) => line.slice(2).split(" ").slice(0, 2).join(" "));
}

describe("the release-it dry run", () => {
  let dir: string;
  let output: string;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "saasaloy-release-order-"));
    const work = join(dir, "work");
    const remote = join(dir, "remote.git");
    const git = (cwd: string, ...args: string[]): void => {
      execFileSync("git", args, { cwd, stdio: "pipe" });
    };
    git(dir, "init", "--quiet", "--bare", remote);
    git(dir, "init", "--quiet", "--initial-branch=main", work);
    for (const [key, value] of [
      ["user.email", "release@example.test"],
      ["user.name", "release"],
      ["commit.gpgsign", "false"],
      ["tag.gpgsign", "false"],
      // release-it parses the remote as a URL, so the local remote hides behind one.
      [`url.${remote}.insteadOf`, "https://example.test/owner/fixture.git"],
    ] as const) {
      git(work, "config", key, value);
    }
    writeFileSync(
      join(work, "package.json"),
      `${JSON.stringify({ name: "release-order-fixture", version: "1.0.0" })}\n`
    );
    // The real config, with the GitHub Release, the preflight hook and npm's registry
    // checks turned off. Everything else, the npm options and every plugin, is real.
    writeFileSync(
      join(work, ".release-it.js"),
      [
        `import real from ${JSON.stringify(join(CLI, ".release-it.js"))};`,
        "export default {",
        "  ...real,",
        "  github: { ...real.github, release: false },",
        "  hooks: {},",
        "  npm: { ...real.npm, skipChecks: true },",
        "};",
        "",
      ].join("\n")
    );
    writeFileSync(join(work, ".gitignore"), "CHANGELOG.md\n");
    git(work, "add", "--all");
    git(work, "commit", "--quiet", "--message", "feat: one");
    git(work, "tag", "--annotate", "--message", "v1.0.0", "v1.0.0");
    git(
      work,
      "remote",
      "add",
      "origin",
      "https://example.test/owner/fixture.git"
    );
    git(
      work,
      "push",
      "--quiet",
      "--set-upstream",
      "origin",
      "main",
      "--follow-tags"
    );
    writeFileSync(join(work, "a.txt"), "a\n");
    git(work, "add", "a.txt");
    git(work, "commit", "--quiet", "--message", "feat: two");
    git(work, "push", "--quiet");

    const result = spawnSync(
      process.execPath,
      [RELEASE_IT, "1.0.1", "--dry-run", "--ci"],
      { cwd: work, encoding: "utf-8" }
    );
    output = `${result.stdout}${result.stderr}`;
    assert.equal(result.status, 0, output);
  });

  after(() => {
    rmSync(dir, { force: true, recursive: true });
  });

  it("bumps the version, commits, tags and pushes", () => {
    assert.deepEqual(releaseSteps(output), [
      "npm version",
      "git commit",
      "git tag",
      "git push",
    ]);
  });

  it("runs no npm publish", () => {
    assert.doesNotMatch(output, /\bnpm (?:stage )?publish\b/);
  });
});

interface Step {
  id?: string;
  if?: string;
  name?: string;
  uses?: string;
  run?: string;
  env?: Record<string, unknown>;
}

interface Job {
  environment?: unknown;
  concurrency?: unknown;
  permissions?: unknown;
  needs?: unknown;
  steps?: Step[];
}

interface Workflow {
  on?: unknown;
  concurrency?: unknown;
  jobs?: Record<string, Job>;
}

function environmentOf(job: { environment?: unknown }): unknown {
  return typeof job.environment === "object" && job.environment !== null
    ? (job.environment as { name?: unknown }).name
    : job.environment;
}

function actionPins(text: string): string[] {
  return [...text.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map(
    (match) => match[1] ?? ""
  );
}

describe("publish.yml", () => {
  const text = readFileSync(PUBLISH_WORKFLOW, "utf-8");
  const workflow = parse(text) as Workflow;

  it("starts only on a push of a v* tag or a dispatch", () => {
    assert.deepEqual(workflow.on, {
      push: { tags: ["v*"] },
      workflow_dispatch: null,
    });
  });

  // A dispatch can name any branch, so the build must stop before it checks out or packs.
  it("refuses a ref that is not a v* tag in the first build step", () => {
    const first = workflow.jobs?.build?.steps?.[0];
    assert.ok(first, "publish.yml has no build step");
    // A GitHub Actions expression, not a JS template.
    // oxlint-disable-next-line no-template-curly-in-string
    assert.equal(first.env?.REF, "${{ github.ref }}");
    assert.match(first.run ?? "", /refs\/tags\/v\*\)/);
    assert.match(first.run ?? "", /exit 1/);
  });

  it("gives an OIDC token only to a job in the npm environment", () => {
    const jobs = Object.entries(workflow.jobs ?? {});
    const publishing = jobs.filter(
      ([, job]) =>
        typeof job.permissions === "object" &&
        job.permissions !== null &&
        "id-token" in job.permissions
    );
    assert.equal(publishing.length, 1, "publish.yml needs one publish job");
    for (const [name, job] of publishing) {
      assert.equal(
        environmentOf(job),
        "npm",
        `job ${name} can mint a token outside the npm environment`
      );
      assert.deepEqual(job.permissions, {
        contents: "read",
        "id-token": "write",
      });
    }
    for (const [name, job] of jobs) {
      if (!publishing.some(([other]) => other === name)) {
        assert.deepEqual(
          job.permissions,
          { contents: "read" },
          `job ${name} has more than contents: read`
        );
      }
    }
  });

  it("pins every action to a 40-character commit SHA", () => {
    const uses = actionPins(text);
    assert.ok(uses.length > 0, "publish.yml has no uses: line");
    for (const action of uses) {
      assert.match(action, /@[0-9a-f]{40}$/, action);
    }
  });

  it("publishes with no NPM_TOKEN secret", () => {
    // The parsed workflow, so the header comment may name the secret it does not use.
    assert.doesNotMatch(JSON.stringify(workflow), /NPM_TOKEN|NODE_AUTH_TOKEN/);
  });
});

describe("release.yml", () => {
  // A GitHub Actions expression, not a JS template.
  // oxlint-disable-next-line no-template-curly-in-string
  const CHECKED_SHA = "${{ needs.preflight.outputs.sha }}";
  const text = readFileSync(RELEASE_WORKFLOW, "utf-8");
  const workflow = parse(text) as Workflow;
  const jobs = Object.entries(workflow.jobs ?? {});

  it("starts only on a dispatch", () => {
    assert.deepEqual(Object.keys(workflow.on as object), ["workflow_dispatch"]);
  });

  it("gives write access only to one job in the release environment", () => {
    const writing = jobs.filter(([, job]) =>
      JSON.stringify(job.permissions ?? {}).includes("write")
    );
    assert.deepEqual(
      writing.map(([name]) => name),
      ["release"]
    );
    const [, release] = writing[0] ?? [];
    assert.equal(environmentOf(release ?? {}), "release");
    assert.deepEqual(release?.permissions, {
      contents: "write",
      actions: "write",
    });
    assert.deepEqual(release?.needs, "preflight");
  });

  it("runs the whole preflight in a read-only job with no environment", () => {
    const preflight = workflow.jobs?.preflight;
    assert.ok(preflight, "release.yml has no preflight job");
    assert.deepEqual(preflight.permissions, { contents: "read" });
    assert.equal(preflight.environment, undefined);
    assert.ok(
      preflight.steps?.some((step) => step.run === "pnpm release:preflight"),
      "the preflight job does not run pnpm release:preflight"
    );
    assert.doesNotMatch(JSON.stringify(preflight), /secrets\./);
  });

  it("reads secrets only in the release environment", () => {
    for (const [name, job] of jobs) {
      if (environmentOf(job) !== "release") {
        assert.doesNotMatch(JSON.stringify(job), /secrets\./, name);
      }
    }
  });

  it("never mints an OIDC token", () => {
    assert.doesNotMatch(JSON.stringify(workflow), /id-token/);
  });

  it("skips the gate only for the commit the preflight checked", () => {
    const steps = workflow.jobs?.release?.steps ?? [];
    const releaseIt = steps.find((step) => step.name === "release-it");
    assert.equal(releaseIt?.env?.SAASALOY_RELEASE_VERIFIED_SHA, CHECKED_SHA);
    assert.doesNotMatch(JSON.stringify(workflow), /SAASALOY_RELEASE_SKIP_GATE/);
  });

  // A workflow-level group made a new run's preflight wait for an old run's approval, and
  // the v0.16.0 release lost eight minutes and one approval to it (ADR 0080).
  it("runs one release job at a time and never queues a preflight", () => {
    assert.equal(workflow.concurrency, undefined);
    assert.equal(workflow.jobs?.preflight?.concurrency, undefined);
    assert.deepEqual(workflow.jobs?.release?.concurrency, {
      group: "release",
      "cancel-in-progress": false,
    });
  });

  it("checks a moved main with release-main-moved.ts before the install", () => {
    const steps = workflow.jobs?.release?.steps ?? [];
    const movedAt = steps.findIndex((step) =>
      (step.run ?? "").includes('node scripts/release-main-moved.ts "$CHECKED"')
    );
    const installAt = steps.findIndex(
      (step) => step.run === "pnpm install --frozen-lockfile"
    );
    assert.ok(movedAt !== -1, "the release job does not check a moved main");
    assert.ok(
      installAt > movedAt,
      "the moved-main check runs after the install"
    );
    assert.equal(steps[movedAt]?.env?.CHECKED, CHECKED_SHA);
  });

  it("dispatches publish.yml at the tag after the release", () => {
    const steps = workflow.jobs?.release?.steps ?? [];
    const releaseAt = steps.findIndex((step) => step.name === "release-it");
    const publishAt = steps.findIndex((step) =>
      (step.run ?? "").includes('gh workflow run publish.yml --ref "v$VERSION"')
    );
    assert.ok(releaseAt !== -1, "release.yml has no release-it step");
    assert.ok(publishAt > releaseAt, "release.yml does not start publish.yml");
  });

  // After a failed guard step, release-it is skipped and the dispatch has nothing to start.
  it("starts publish.yml only when release-it ran", () => {
    const steps = workflow.jobs?.release?.steps ?? [];
    const releaseIt = steps.find((step) => step.name === "release-it");
    const publish = steps.find((step) =>
      (step.run ?? "").includes("gh workflow run publish.yml")
    );
    assert.equal(releaseIt?.id, "release_it");
    const condition = publish?.if ?? "";
    assert.match(condition, /!cancelled\(\)/);
    assert.match(condition, /steps\.release_it\.outcome == 'success'/);
    assert.match(condition, /steps\.release_it\.outcome == 'failure'/);
    assert.doesNotMatch(condition, /always\(\)/);
  });

  it("pins every action to a 40-character commit SHA", () => {
    const uses = actionPins(text);
    assert.ok(uses.length > 0, "release.yml has no uses: line");
    for (const action of uses) {
      assert.match(action, /@[0-9a-f]{40}$/, action);
    }
  });
});
