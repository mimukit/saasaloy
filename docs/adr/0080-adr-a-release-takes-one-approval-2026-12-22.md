# 0080: A release takes one approval

The v0.16.0 release on 2026-12-22 took 36 minutes from the first start to npm, and most of that time was waiting. Three gaps caused it. First, the owner approved twice: the `release` job, and then the `publish` job in the environment `npm`, whose `build` job had passed 12 minutes earlier. Second, the workflow-level `concurrency: release` group held a new run's `preflight` for 8 minutes behind an old run that waited for its approval, and that old run then failed and spent an approval. Third, any commit on `main` during the approval wait failed the release, so v0.15.0 and v0.16.0 each needed two runs.

**The owner approves a release once, at the `release` job.** The environment `npm` keeps its deployment rule (`v*` tags only), and the npm trusted publisher still names `publish.yml` and the environment `npm`, but the environment has no required reviewer. `publish.yml` publishes as soon as its `build` job passes. **The concurrency group `release` moves from the workflow to the `release` job**, so one release job runs at a time and no `preflight` waits. **A `main` that moved during the approval wait no longer stops the release when the preflight's commit is an ancestor of it and only release-neutral paths changed:** `docs/` outside `docs/wiki/`, and `.agents/`. `scripts/release-main-moved.ts` decides it, in the first guard step of the `release` job and again in the preflight's `before:init` hook. **The step that starts `publish.yml` runs only when the release-it step ran**, so a failed guard step reports one cause.

## Status

accepted. Amends [ADR 0064](0064-adr-the-cli-publishes-from-a-tag-started-approved-oidc-workflow-2026-11-19.md): its rule that the `publish` job waits for the owner's approval in the environment `npm` no longer holds, and the rest of it does. Amends [ADR 0073](0073-adr-the-cli-release-runs-in-a-dispatched-approved-workflow-2026-12-07.md): its consequences "The owner approves twice" and "A moved `main` stops the release before any write" no longer hold as written.

## Considered Options

- **Keep the second approval.** Rejected. The repository has one collaborator, `mimukit`, who is an admin. The token that could push a `v*` tag can also approve the `npm` deployment, so the second approval does not stop a stolen token. It stops only a tag pushed by hand on the wrong commit, and the `build` job already refuses a tag that is not on `main` or that does not equal `v` plus the `packages/cli` version.
- **A tag ruleset that lets only the release workflow create `v*` tags.** Not now. The only collaborator is an admin and bypasses a ruleset by role, so the ruleset would stop nobody today. Reconsider it when a second person gets write access.
- **One run with three jobs, `preflight`, `release` and `publish`, and one approval page.** Rejected. npm's trusted publisher names the workflow file, so the publish job would have to move into `release.yml`, and a tag pushed from a local checkout would stop publishing (the reason ADR 0073 rejected `workflow_call`).
- **Accept any fast-forward of `main` during the wait.** Rejected. A commit under `packages/`, `modules/`, `apps/`, `scripts/` or `docs/wiki/` changes the tarball, the gate or the site, and the preflight did not check it.

## Consequences

- **npm offers a version about one minute after its tag.** The tag still reaches GitHub first, by construction (ADR 0062).
- **A tag pushed from a local checkout publishes with no approval.** That path is the fallback for a GitHub Actions outage, which only the owner starts, so the owner's decision to push the tag is the approval.
- **A plan, a QA plan, an ADR or a research report can land during the approval wait.** The release commits on top of it, and its changelog lists it. A change to `docs/wiki/` still stops the release, because the site deploys the wiki at the tag. So a wiki restamp before a release lands before the workflow starts.
- **Two runs can now run their preflights at the same time.** Only one `release` job runs at a time, and a pending one replaces an older pending one, as GitHub concurrency does. The `release` skill reports an open run for the same version before it starts another.
- **The environment `npm` setting is part of the decision.** Its required reviewer is removed in the repository settings. CONTRIBUTING.md, "GitHub setup", names the setting.

## References

Releases: v0.15.0 and v0.16.0, each with a first run that failed on a moved `main` (`release.yml` runs 50033715089 and 51055717326). Prior: [ADR 0062](0062-adr-the-default-registry-reads-the-release-tag-of-the-cli-2026-11-17.md), [ADR 0064](0064-adr-the-cli-publishes-from-a-tag-started-approved-oidc-workflow-2026-11-19.md), [ADR 0073](0073-adr-the-cli-release-runs-in-a-dispatched-approved-workflow-2026-12-07.md). Code: `.github/workflows/release.yml`, `.github/workflows/publish.yml`, `scripts/release-main-moved.ts`, `scripts/release-preflight.ts`. Tests: `scripts/release-main-moved.test.ts`, `scripts/release-order.test.ts`.
