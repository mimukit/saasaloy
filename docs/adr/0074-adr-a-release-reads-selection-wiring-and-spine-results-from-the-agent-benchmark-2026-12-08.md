# 0074: A release reads selection, wiring and spine results from the agent benchmark

Until this record, a release that touched any base skill, the unattended CLI contract or a module of `MVP_MODULES` called for three full interview builds, about one hour and $18 of agent usage, and those builds tested almost the same 15 modules (plan [0134](../plans/0134-plan-agent-bench-module-coverage-2026-12-07.md)). **The release preflight now reads three kinds of result from the reports in `docs/research/`: a selection result for each case that `--select changed` picks, a wiring result for each module that `--wire changed --max 6` picks, and one spine result, an interview build, only when a spine path changed.** A spine path is a file of `saasaloy-setup`, `saasaloy-build`, `saasaloy-feature`, `saasaloy-landing-copy` or `saasaloy-design` under the base template's skills, or a file of the unattended CLI contract (ADR 0046). A module change never calls for a spine build, and a change to any other base skill, such as `saasaloy-deploy`, calls for nothing. `node scripts/agent-bench.ts --release` runs exactly what the check calls for and writes one `report.md`, because the preflight and the run both read `readBenchNeeds` in `scripts/agent-bench/release.ts`. The check still only warns: the benchmark runs on demand and never blocks a release.

## Status

accepted. It replaces the rule of plan 0109, "Which releases need a run", which no earlier ADR recorded.

## Considered Options

- **Keep three interview builds for every gated change.** Rejected. It costs about $18 for each release and covers about 19 of 64 modules.
- **Ask for a wiring result for every changed module.** Rejected. A typical release changes 20 to 55 modules, so the run would take hours. The limit of 6 orders never-wired modules first, and a report that lists a module under `## Waiting` covers it until the module changes again.
- **Block a release on a FAIL.** Rejected. A real run spends agent usage and depends on the vendor's service, so the owner decides when to run it.
- **A state file for the wiring history.** Rejected. The wiring rows in earlier reports already say which modules were wired.

## Consequences

- **A result covers per case, per module and per spine.** A result counts when its revision is an ancestor of HEAD and no change after it would call for it again: for a case, no select-all path and no change to one of its modules; for a wiring module, no change to that module; for the spine, no spine path. One report no longer has to cover the whole release.
- **The spine brief rotates.** The run builds the brief whose newest spine result is the oldest, so three releases with spine changes build all three briefs once.
- **Brief mode is gone.** `--brief` only names the interview's brief. The October baseline report keeps its evidence, and an older report's brief-mode block does not count as a spine result.
- **A report keeps its stage blocks.** The gate splits a report at each `Stage: select`, `Stage: wire` and `Brief:` line, so a `--release` report, a stage's own report and the older score reports all parse.

## References

Plan: [`0134-plan-agent-bench-module-coverage-2026-12-07.md`](../plans/0134-plan-agent-bench-module-coverage-2026-12-07.md). Prior: [ADR 0046](0046-adr-the-cli-runs-unattended-by-refusing-never-by-guessing-2026-10-21.md). Code: `scripts/bench-gate.ts`, `scripts/agent-bench/release.ts`, `scripts/agent-bench.ts`, `scripts/release-preflight.ts`. Tests: `scripts/release-preflight.test.ts`.
