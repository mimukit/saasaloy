---
name: release
description: Release a new version of the saasaloy CLI from this repo, from the readiness checks through the tag, the GitHub Release, the docs site deploy, the npm publish and the check that npm and saasaloy.com serve the new version. Use when the maintainer says "release the CLI", "cut 0.10.0", "ship a new version", "publish to npm", "is main ready to release", or "the publish failed", even if they do not name the skill.
---

# release

This skill releases `packages/cli` as [`saasaloy`](https://www.npmjs.com/package/saasaloy) on npm. It holds the order of the steps and the points where the agent stops for the owner. The rules live in one place, `CONTRIBUTING.md`, section "Releasing". Read that section at the start of every run, because this file names its subsections and does not copy them. When the two disagree, `CONTRIBUTING.md` is right, and this file needs a fix.

**Ground truth:** `CONTRIBUTING.md` "Releasing", [ADR 0073](../../../docs/adr/0073-adr-the-cli-release-runs-in-a-dispatched-approved-workflow-2026-12-07.md) (the release runs in `release.yml`), [ADR 0062](../../../docs/adr/0062-adr-the-default-registry-reads-the-release-tag-of-the-cli-2026-11-17.md) (the CLI reads the registry at its own tag), [ADR 0064](../../../docs/adr/0064-adr-the-cli-publishes-from-a-tag-started-approved-oidc-workflow-2026-11-19.md) (the tag starts `publish.yml`, npm trusted publishing), [ADR 0080](../../../docs/adr/0080-adr-a-release-takes-one-approval-2026-12-22.md) (one approval, the job-level concurrency group, a release-neutral move of `main`), `packages/cli/.release-it.js`, `scripts/release-main-moved.ts`, `scripts/release-preflight.ts`, `.github/workflows/release.yml`, `.github/workflows/publish.yml`.

## What the release does

The agent starts `.github/workflows/release.yml` on GitHub. It never runs `pnpm release` on this box, because the smoke needs more memory than a small dev box has.

1. The `preflight` job runs `pnpm release:preflight`: the token, the sync with origin, the update notes, the stale docs pages (a warning only), the npm state of the last tag, the benchmark suggestion (a warning only), `llms.txt`, the full gate and the tarball smoke.
2. The `release` job waits for the owner's approval in the GitHub environment `release`. Then release-it sets the version in `packages/cli/package.json`, writes `packages/cli/CHANGELOG.md`, commits `chore(repo): release vX.Y.Z`, tags `vX.Y.Z`, pushes, and creates the GitHub Release.
3. The `after:release` hook deploys saasaloy.com at the tag, through `wrangler deploy --tag vX.Y.Z`.
4. The job starts `.github/workflows/publish.yml` at the tag. Its `publish` job runs in the GitHub environment `npm` with no approval, and publishes with provenance about one minute after the tag.

Steps 2 to 4 cannot be undone. After the push, the version is spent.

## Stop points

The agent stops and waits for the owner at these points, and at no other:

- **The plan.** Before it starts the workflow, the agent reports the version and the command (step 4 below). Starting the workflow changes nothing, so a clear request to release that version is enough.
- **A login, a token or a secret.** The agent asks for it and never starts a browser login (step 3).
- **The release approval.** The owner approves the `release` job on GitHub (step 6). It is the only approval in a release.
- **A decision after the push.** A failure after the tag goes to the owner with the recovery steps from `CONTRIBUTING.md` (step 9).

The agent never approves a deployment, also when its token could.

## Procedure

### 1. Decide whether to release

Read the commits since the last tag:

```sh
git fetch origin main --tags --quiet && tag="$(git describe --tags --match='v*' --abbrev=0 origin/main)" && echo "$tag" && git log --no-merges --format='%h %s' "$tag..origin/main"
```

Apply "When to release" in `CONTRIBUTING.md`. A change under `packages/cli/**` or `modules/**` calls for a release. Commits that are all `docs`, `chore` or `refactor` do not. If nothing calls for a release, say so and stop.

### 2. Pick the version

Read the version in `packages/cli/package.json` on `origin/main`, and compare it with the last tag.

- **The file holds a higher version than the tag.** A PR already set it, as "Modules that need a new CLI" requires. Use that version, with `--only-version`.
- **The file holds the tag's version.** Propose the bump from "Picking the bump": before `1.0.0`, a breaking change or a `feat` is a minor bump, and a `fix` or `perf` is a patch bump. release-it sets the version in the release commit, so no PR is needed. Never propose `1.0.0`. Only the owner decides it.

Always pass the version on the command line. Without it, `--ci` makes release-it pick a bump on its own.

### 3. Check that a release can start

Run these read-only checks, and collect every result before you report. They read `origin/main`, so any checkout works, a worktree included.

| Check | Command | Pass |
|---|---|---|
| GitHub | `gh auth status` | logged in to `mimukit`, scopes include `repo` and `workflow` |
| No release running | `gh run list --workflow release.yml --limit 5 --json databaseId,status,displayTitle,headSha` | no run with status `queued`, `pending`, `waiting` or `in_progress`; an open run for the same version is reported to the owner, who cancels it or keeps it, and the agent never starts a second run beside it |
| Last tag on npm | `npm view saasaloy@<last tag version> version` | prints the version; E404 means the last publish never finished, see step 9 |
| Update notes | `node --input-type=module -e 'import("./scripts/release-preflight.ts").then((m) => m.runUpdateNoteCheck())'` | ends with "every breaking commit since vX has an update note" |
| Stale docs | `pnpm docs:stale` | "every hand-written page is current" |

Run the last two in a clean checkout at `origin/main`, because they read `HEAD`.

This box needs no npm login, no wrangler login and no Docker for a release. The `release` environment holds the Cloudflare token, and `publish.yml` publishes through trusted publishing. When `gh` has no login, ask the owner for a GitHub token with the `repo` and `workflow` scopes, set it as `GH_TOKEN` for the commands, and never write it into a file in the repo.

Two checks need a decision rather than a fix:

- **Stale docs.** For each listed page, read it against the commits that `docs:stale` names, fix the text that is now wrong, and move its stamp line to the current `main` commit and date. A page whose text is still right gets only the new stamp. These edits go to `main` in their own `docs(wiki)` commit before the agent starts the workflow, because the site deploys the pages at the tag, and a `docs/wiki/` commit during the approval wait stops the release (ADR 0080). Plans, QA plans, ADRs and research reports may land during the wait. The preflight only warns, so the owner may also release first and fix the pages later.
- **The benchmark.** The benchmark is on demand and never blocks a release. Run the check from "The agent benchmark" in `CONTRIBUTING.md` early: the preflight's benchmark step names the selection cases, the wiring modules and the spine build that the changes since the last tag call for, and whether a report in `docs/research/` covers each. When a result is missing or failed, suggest `node scripts/agent-bench.ts --release --agent claude` to the owner in step 4, with the reason and the cost (agent usage; the target is under 30 minutes and $10). Start a run only when the owner asks for one. Without that request, the release goes on.

### 4. Report the plan

Report the readiness table, the commits since the last tag, the version, and the exact command. When step 3 found that a benchmark run is suggested, say so and name the results it calls for, but do not wait for a run. Name what the approved `release` job does that cannot be undone: the tag, the push to `main`, the GitHub Release and the site deploy.

The command is one of these:

```sh
gh workflow run release.yml --ref main -f version=X.Y.Z                      # release-it sets X.Y.Z in the release commit
gh workflow run release.yml --ref main -f version=X.Y.Z -f only_version=true # packages/cli/package.json already holds X.Y.Z
```

When the owner asked to release this version, go on to step 5. When the owner asked only whether `main` is ready, stop here.

### 5. Start the workflow and wait for the preflight

Run the command. Then find the run:

```sh
gh run list --workflow release.yml --limit 1 --json databaseId,status,url,displayTitle
```

Read the job states:

```sh
gh run view <run id> --json jobs -q '.jobs[] | .name + " " + .status + " " + (.conclusion // "")'
```

Read them again every 30 seconds until `preflight` is `completed`, in one background command with its output in a log file in your scratch directory. Do not use `gh run watch` here, because it waits until the whole run completes, and the run does not complete while `release` waits for the approval.

When `preflight` failed, read `gh run view <run id> --log-failed` and go to step 9.

### 6. Hand the release approval to the owner

When `preflight` passed, check at once that the `release` job waits for the approval. This command prints `release` while it waits:

```sh
gh api repos/mimukit/saasaloy/actions/runs/<run id>/pending_deployments -q '.[].environment.name'
```

Then give the owner the run URL and these steps: select **Review deployments**, tick `release`, select **Approve and deploy**. Stop until the owner says it is approved. When the owner says so, read the approvals before you go on:

```sh
gh api repos/mimukit/saasaloy/actions/runs/<run id>/approvals -q '.[] | .user.login + " " + .state'
```

An empty answer means GitHub did not save the approval. Tell the owner, and send the steps again.

Then wait for the `release` job to finish: run `gh run watch <run id> --exit-status` in the background, with its output in a log file in your scratch directory. When it passed, its log ends with these lines, then `🏁 Done`, and then the start of `publish.yml`:

```
✔ Git commit
✔ Git tag
✔ Git push
✔ GitHub create release
✔ pnpm -w run release:deploy vX.Y.Z
```

When it failed, read `gh run view <run id> --log-failed` and go to step 9. If the `release` job ran with no approval, the environment `release` has lost its required reviewer. Tell the owner, and name the settings in "GitHub setup" in `CONTRIBUTING.md`.

### 7. Wait for the publish

Find the `publish` run for the tag:

```sh
gh run list --workflow publish.yml --limit 1 --json databaseId,headBranch,event,status,url
```

Its `headBranch` is `vX.Y.Z` and its `event` is `workflow_dispatch`. Wait for it with `gh run watch <run id> --exit-status` in the background, with its output in a log file in your scratch directory. It takes about one minute and needs no approval.

When the `publish` job waits for a deployment approval, the environment `npm` has a required reviewer again, against ADR 0080. Tell the owner, and name the setting in "GitHub setup" in `CONTRIBUTING.md`. The owner approves that run or removes the reviewer; the agent never approves it.

When it failed, read `gh run view <run id> --log-failed` and go to step 9.

### 8. Check what users get

Start this step only after the `publish` job of step 7 is `completed` with `success`. Before that, a missing version on npm says nothing. After the `publish` job passes, npm needs one or two minutes before it serves the version. Ask the registry directly, because the local npm cache can hold the old answer:

```sh
curl -s -H 'Cache-Control: no-cache' https://registry.npmjs.org/saasaloy | node -e 'let s="";process.stdin.on("data",(d)=>(s+=d)).on("end",()=>console.log(JSON.parse(s)["dist-tags"].latest))'
```

Check again every 15 seconds for up to five minutes, until it prints `X.Y.Z`. Then check the rest:

| Check | Command | Pass |
|---|---|---|
| npm version | `npm view saasaloy@X.Y.Z version --prefer-online` | `X.Y.Z` |
| Provenance | `npm view saasaloy@X.Y.Z dist.attestations.provenance --json` | holds `predicateType` |
| Site | `curl -s https://saasaloy.com/docs \| grep -o 'vX.Y.Z' \| head -1` | `vX.Y.Z` |
| GitHub Release | `gh release view vX.Y.Z --json url -q .url` | a URL |
| Release commit | `git fetch origin main --tags && git log -1 --format='%h %s' origin/main` | `chore(repo): release vX.Y.Z` |

Report each result, the release URL, the release run URL and the publish run URL.

### 9. When something fails

Read the matching section of `CONTRIBUTING.md` before you act. Never rerun the `release` workflow or `pnpm release` for a version that has a tag, never move or delete a tag, and never rewrite `main`.

| Symptom | Cause | Action |
|---|---|---|
| `preflight`: `A release runs on main only` | the run started on another branch | start it again with `--ref main` |
| `preflight`: `The version ... is not X.Y.Z` | a `v` or a typo in the input | start it again with the bare version |
| `preflight`: breaking change without an update note | a breaking commit has no note | "Breaking changes need an update note"; the fix is a new commit with `Update-Note-For: <full sha>` |
| `preflight`: `vX is not published on npm` | the last publish never finished | finish that publish first, with the rows below |
| `preflight`: a gate script or the smoke failed | a real failure on `main`, or a network failure in the smoke | fix it on `main` with a normal commit, or rerun the failed job on GitHub for a network failure, then start again |
| `release`: `origin/main moved ... changes what the release ships` | a commit outside the release-neutral paths landed during the approval wait | start the workflow again; the new run checks the new commit |
| `release`: `The tag vX.Y.Z already exists` | the version is spent | pick the next version |
| `release`: release-it failed before `Git push` | see the log | fix the cause, then start the workflow again for the same version |
| `release:deploy` failed after the push | the Cloudflare token or the build | the job still starts `publish.yml`; the owner runs the rerun command the hook printed from a checkout with a wrangler login, or fixes `CLOUDFLARE_API_TOKEN` in the environment `release` |
| `start the npm publish` failed with the tag on GitHub | the dispatch failed | `gh workflow run publish.yml --ref vX.Y.Z` |
| `publish` job: `npm error 404 Not Found - PUT https://registry.npmjs.org/saasaloy` | the trusted publisher on npmjs.com is missing or does not match | the owner opens the package's Access settings on npmjs.com and sets GitHub Actions, `mimukit`, `saasaloy`, `publish.yml`, environment `npm`; then `gh run rerun <run id> --failed` |
| `publish` job: any other failure | see the log | `gh run view <run id> --log-failed`, then "If the publish fails" |
| GitHub Release missing after the push | release-it stopped after the push | `gh release create vX.Y.Z --notes-from-tag` |

When GitHub Actions cannot run the `release` workflow, the fallback is "Releasing from a local checkout" in `CONTRIBUTING.md`. Only the owner chooses it, on a machine with more than 8 GB of memory.

The token publish in "If the publish fails" is for a GitHub Actions outage only. It has no provenance and needs the owner's npm login with 2FA, so only the owner starts it.

## Hand-off

Close with:

- The version, the release commit, and the GitHub Release URL.
- The site result: the footer shows `vX.Y.Z`, or the deploy failed and its rerun command.
- The npm result: `latest` is `X.Y.Z` with provenance, or the publish run URL and what it waits for.
- Any page that `docs:stale` listed and the owner chose to fix later.
- One next move. When everything passed, there is none.
