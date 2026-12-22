# 0073: The CLI release runs in a dispatched, approved workflow

The 0.14.0 release failed three times on the maintainer's box, each time in the preflight. The box has a 6 GB cgroup limit, and the tarball smoke builds two full projects at once, so the OOM killer stopped `typecheck` with exit 137 and also stopped the agent that ran the release. The same smoke passes on GitHub's `ubuntu-latest` runner. The site deploy in the release also needed a wrangler login on that box. Plan [0133](../plans/0133-plan-release-runs-in-github-actions-2026-12-07.md) settled the move with the owner on 2026-12-07.

**The owner starts a release with `.github/workflows/release.yml`, a `workflow_dispatch` workflow on `main` with the inputs `version` and `only_version`.** A `preflight` job with `contents: read` runs the whole `pnpm release:preflight`, the gate and the smoke included. A `release` job needs it and runs in the GitHub environment `release`, which has the owner as required reviewer and allows the `main` branch only. After the approval it runs release-it with `--ci`: the version bump, the changelog, the `chore(release): vX.Y.Z` commit, the tag, the push with the job's `GITHUB_TOKEN`, the GitHub Release, and the `after:release` site deploy with the environment secret `CLOUDFLARE_API_TOKEN`. Its preflight hook gets `SAASALOY_RELEASE_VERIFIED_SHA`, and the preflight skips the gate and the smoke only when that SHA equals `HEAD`. **A push with `GITHUB_TOKEN` starts no other workflow, so the job then runs `gh workflow run publish.yml --ref vX.Y.Z`.** GitHub starts a `workflow_dispatch` run from `GITHUB_TOKEN`. `publish.yml` keeps its tag push trigger, gains `workflow_dispatch`, and its `build` job fails first when the ref is not a `v*` tag. The `npm` environment approval and npm trusted publishing do not change.

## Status

accepted. Amends [ADR 0064](0064-adr-the-cli-publishes-from-a-tag-started-approved-oidc-workflow-2026-11-19.md): its rule that `publish.yml` starts only on a `v*` tag push now reads "on a `v*` tag push or a dispatch at a `v*` tag", and its premise that the local preflight ran the gate on the tagged commit now names the `preflight` job. Every other part of ADR 0064 holds. Amended by [ADR 0080](0080-adr-a-release-takes-one-approval-2026-12-22.md): the owner approves once, at the `release` job; the concurrency group sits on that job; and a `main` that moved only in release-neutral paths no longer stops the release.

## Considered Options

- **Keep the local release and serialize the smoke.** Rejected. It keeps the release on one machine's memory, logins and uptime, and a serial smoke takes longer on every run.
- **A GitHub App token for the push, so the tag push starts `publish.yml` as before.** Rejected. It adds a long-lived private key to rotate, and the dispatch reaches the same `publish.yml` run with no new secret.
- **Call `publish.yml` with `workflow_call`.** Rejected. npm checks the file name of the calling workflow, so the trusted publisher would have to name `release.yml`, and a tag pushed from a local checkout would stop publishing.
- **Repository secrets for Cloudflare.** Rejected. Any workflow on any branch could read them. Environment secrets reach only the approved job on `main`.

## Consequences

- **The owner approves twice.** Each job that names an environment with a required reviewer waits for its own approval. The release, the push and the site deploy share the `release` job, so the owner approves `release` once and `npm` once.
- **The release job runs install scripts next to a write token.** `pnpm install` in the `release` job sees `contents: write` and the Cloudflare token, as it did on the maintainer's box. The job has no dependency cache and pins every action to a commit SHA, as `publish.yml` does.
- **A moved `main` stops the release before any write.** The fast checks of the preflight run again in the `release` job, and "local `main` equals `origin/main`" fails when a commit lands during the approval wait.
- **The local `pnpm release` stays as the fallback** for a GitHub Actions outage. It still needs a GitHub token, a wrangler login and more than 6 GB for the smoke.
- **A later branch rule on `main` needs a bypass** for the release job's push, or the release stops after the approval.
- **The site deploy can fail after the tag.** The workflow dispatches `publish.yml` whenever the tag is on origin, so a failed deploy does not hold back npm. The deploy rerun stays the one in CONTRIBUTING.md.

## References

Plan: [`0133-plan-release-runs-in-github-actions-2026-12-07.md`](../plans/0133-plan-release-runs-in-github-actions-2026-12-07.md). Prior: [ADR 0062](0062-adr-the-default-registry-reads-the-release-tag-of-the-cli-2026-11-17.md), [ADR 0064](0064-adr-the-cli-publishes-from-a-tag-started-approved-oidc-workflow-2026-11-19.md), [ADR 0071](0071-adr-the-site-deploys-from-main-with-content-from-the-release-tag-2026-11-25.md). Code: `.github/workflows/release.yml`, `.github/workflows/publish.yml`, `scripts/release-preflight.ts`. Tests: `scripts/release-order.test.ts`, `scripts/release-preflight.test.ts`.
