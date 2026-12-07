# Plan: the CLI release runs in GitHub Actions

## Context

The 0.14.0 release failed three times on the maintainer's devaloy box, each time in the preflight, before any git step. The box has a 6 GB cgroup limit and 6 CPUs, and `memory.events` counts 15 `oom_kill`. `pnpm release:smoke` builds two full projects at the same time, and each one runs turbo `typecheck` over all its workspaces at once; only `pnpm test` takes turns (`scripts/release-smoke.ts:1032`). The OOM killer stopped `typecheck` with exit 137 twice, and it also stopped the agent and the T3 server. The same smoke passed on GitHub's `ubuntu-latest` runner (16 GB, 4 CPUs) in the scheduled `smoke` workflow on `cc82de38` on 2026-12-06. The site deploy in the same release also needs a wrangler login on the releasing box.

The goal is a release that does not depend on the box that starts it. The owner starts a workflow, approves two deployments on GitHub, and gets a tag, a GitHub Release, a site at the tag and an npm version with provenance.

Target: the first run of `release.yml` releases 0.14.0 from `cc82de38` or later, with `npm view saasaloy@0.14.0 dist.attestations.provenance` set and the saasaloy.com footer at `v0.14.0` (measured after release).

## Design decisions (settled)

| Decision | Resolution |
|----------|-----------|
| Where the release runs | A new `.github/workflows/release.yml`, started by `workflow_dispatch` on `main`, on `ubuntu-latest`. |
| Inputs | `version` (string, `X.Y.Z`, required) and `only_version` (boolean, default false). The workflow validates `version` against a semver pattern in a step that reads it through `env`, never through `${{ }}` in a `run:` script. |
| Approval | The release job runs in a new GitHub environment `release` with the owner as required reviewer. The approval replaces the chat confirmation of the `release` skill. Each job that names an environment with a required reviewer asks for its own approval, so the release-it run, the push and the site deploy share one job. |
| How the tag starts the npm publish | Owner pick, 2026-12-07: **dispatch**. The release job pushes with the workflow's `GITHUB_TOKEN`, which starts no `push` workflow, then runs `gh workflow run publish.yml --ref vX.Y.Z`. GitHub makes an exception for `workflow_dispatch`, so that run starts. `publish.yml` gets a `workflow_dispatch` trigger, and its `build` job fails before the approval screen when `github.ref` is not a `refs/tags/v*` ref. The trusted publisher on npmjs.com (`publish.yml`, environment `npm`) does not change. Rejected: a GitHub App token (one more long-lived secret), and `workflow_call` (npm would name `release.yml` as the trusted publisher, and the local tag push would stop publishing). |
| Secrets and their scope | Owner pick, 2026-12-07: the environment `release` holds the secret `CLOUDFLARE_API_TOKEN` (Workers Scripts: Edit on the Brainaloy Labs account only). The workflow passes the variable `PUBLIC_CF_ANALYTICS_TOKEN` to the site build (`apps/web/src/lib/analytics.ts:8`), and the owner leaves it unset (owner pick, 2026-12-07): Web Analytics for saasaloy.com uses automatic setup at the edge, and a build token would add a second beacon. The environment allows the `main` branch only. The push uses `GITHUB_TOKEN` with `contents: write` in the release job only; there is no push secret. |
| Preflight split | A `preflight` job with `contents: read` and no environment runs the whole `pnpm release:preflight` on the dispatched commit and outputs its SHA. The `release` job needs it, checks out that SHA's `main`, and runs release-it, whose `before:init` hook runs the preflight again with `SAASALOY_RELEASE_VERIFIED_SHA=<sha>`. When that value equals `HEAD`, the preflight skips the gate and the smoke, because the `preflight` job ran them on the same commit. Every fast check still runs, including "local `main` equals `origin/main`", so a `main` that moved during the approval stops the release before any write. |
| Release identity | The release commit and the annotated tag carry `github-actions[bot]` as author. `HUSKY=0` in the job, as in `publish.yml`. |
| The local path | Owner pick, 2026-12-07: `pnpm release` stays as the fallback for a GitHub Actions outage. `.release-it.js` keeps both hooks. CONTRIBUTING.md names the workflow as the normal path and the local path as the fallback, with its wrangler login and a warning that the smoke needs more than 6 GB. |
| The `release` skill | It starts the workflow with `gh workflow run release.yml`, waits for the preflight, hands the `release` approval to the owner, waits for the release job, hands the `npm` approval to the owner, then checks npm and the site as today. The agent never approves either deployment. |
| Smoke memory | Owner pick, 2026-12-07: out of this change. A follow-up issue proposes an opt-in serial mode for `scripts/release-smoke.ts`. |
| Action pins | Every `uses:` in `release.yml` is pinned to a commit SHA, with the same versions `publish.yml` pins. `scripts/release-order.test.ts` checks it. |
| ADR | A new ADR 0073 records the move. It supersedes the part of ADR 0064 that says the maintainer cuts the release by hand on a local checkout and that the local preflight ran the gate, and the part that says `publish.yml` starts only on a tag push. |
| Tests | The existing `node:test` suite in `scripts/release-order.test.ts` grows a `release.yml` block that parses the workflow with `yaml`. `scripts/release-preflight.test.ts` covers the verified-SHA rule as a pure function. |

## Approach

The workflow reuses the scripts the local release runs: `pnpm release:preflight`, `pnpm release` (release-it with `packages/cli/.release-it.js`) and its `after:release` hook `pnpm -w run release:deploy vX.Y.Z`. The checkout, pnpm and Node steps copy `publish.yml`, without a dependency cache, because the job can push to `main` and deploy production. The smoke steps copy `smoke.yml`.

### Phase 1: the ADR (built 2026-12-07)

Write ADR 0073 with `domainkit`, and mark ADR 0064's status as amended by it. Run `pnpm docs:generate`.

Done when: `docs/adr/0073-*.md` exists, ADR 0064's status line names it, and `pnpm docs:check` passes.

### Phase 2: the preflight skips what an earlier job ran (built 2026-12-07)

Add `gateRanOn(env, head)` to `scripts/release-preflight.ts`: true when `SAASALOY_RELEASE_VERIFIED_SHA` equals the full `HEAD` SHA. When true, the preflight skips the gate scripts and the smoke and prints the SHA it trusts. A value that differs from `HEAD` fails the preflight, because the commit changed after the checks ran.

Done when: `scripts/release-preflight.test.ts` covers the equal, unset and different cases, and the repo's done-gate passes.

### Phase 3: `release.yml` and the dispatch in `publish.yml` (built 2026-12-07)

Write `.github/workflows/release.yml` with the jobs `preflight` and `release`, a `concurrency` group `release` that never cancels, and top-level `permissions: contents: read`. The `release` job has `environment: release`, `permissions: contents: write, actions: write`, and these steps: check out `main` with full history, check that `origin/main` is the preflight SHA, install, set the git identity, run `pnpm release <version> [--only-version] --ci` with `GITHUB_TOKEN`, `CLOUDFLARE_API_TOKEN`, `PUBLIC_CF_ANALYTICS_TOKEN` and `SAASALOY_RELEASE_VERIFIED_SHA`, then dispatch `publish.yml` at the tag when the tag is on origin, also after a failed deploy.

Add `workflow_dispatch` to `publish.yml` and a first `build` step that refuses a ref that is not `refs/tags/v*`. Update the header comments of `publish.yml`, `site.yml` and `.release-it.js` that say where the release runs.

Extend `scripts/release-order.test.ts`: `publish.yml` starts only on a `v*` tag push or a dispatch, and its first `build` step refuses a non-tag ref; `release.yml` starts only on `workflow_dispatch`, gives `contents: write` and the Cloudflare secret only to a job in the `release` environment, gives no job `id-token`, pins every action, and dispatches `publish.yml`.

Done when: actionlint from the pinned Docker image passes on both workflows, and the repo's done-gate passes.

### Phase 4: docs and the skill (built 2026-12-07)

Rewrite CONTRIBUTING.md "Releasing": "Running it", "Machine setup", "The preflight" and "Approving the publish" for the workflow, and a "Releasing from a local checkout" subsection for the fallback. Rewrite `.agents/skills/release/SKILL.md` for the workflow. List the GitHub settings the owner applies. Run `pnpm docs:stale` and update any covering page.

Done when: `pnpm docs:stale` lists no page this change covers, and the repo's done-gate passes.

### Phase 5: owner setup and the first run

Attended: the owner creates the environment `release` and its secret and variable, merges the change, and starts the first run.

1. Settings, Environments, New environment `release`. Required reviewers: `mimukit`. Leave "Prevent self-review" off, because the owner starts the run and approves it. Deployment branches and tags: "Selected branches and tags", rule `main`.
2. In `release`, add the secret `CLOUDFLARE_API_TOKEN`: a Cloudflare API token from the "Edit Cloudflare Workers" template, limited to the Brainaloy Labs account (`bde653ea530f2e51ffe50e98701dd1ac`) and, for zone resources, the `saasaloy.com` zone.
3. Leave the variable `PUBLIC_CF_ANALYTICS_TOKEN` unset in `release`, because the edge already adds the beacon.
4. Leave the environment `npm` and the npm trusted publisher as they are.

Done when: `gh workflow run release.yml -f version=0.14.0` releases 0.14.0, `npm view saasaloy@0.14.0 dist.attestations.provenance --json` holds `predicateType`, and `https://saasaloy.com/docs` shows `v0.14.0`.

## Open questions

- Is `--only-version` right for 0.14.0? `packages/cli/package.json` on `main` decides it at run time; the skill reads it.
- Does release-it's `requireUpstream` pass in the job? The job sets `git branch --set-upstream-to=origin/main main` after the checkout; the first run confirms it.
- After the first commit, `pnpm docs:stale` may list `docs/wiki/how-to/contribute-a-module.md`, which covers `CONTRIBUTING.md` and `.agents/skills/**`. Its text does not describe the release steps, so it needs only a new stamp.

## Non-goals

- A serial mode for the smoke on small boxes (follow-up issue).
- Branch protection or rulesets on `main`. A later ruleset needs a bypass for the release job's push.
- Any change to the npm trusted publisher, the `npm` environment or the `publish` job.
- Automatic releases on merge.
