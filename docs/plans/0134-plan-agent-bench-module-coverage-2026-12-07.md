# Plan: a cheaper agent benchmark that covers every module

Grilled: 2026-12-07

## Context

The agent benchmark (`scripts/agent-bench.ts`, plan 0074, plan 0109) builds three apps from scratch for each release: Shelfnote, Prepline and Receiptbox. Each build runs a 10 to 17 turn interview, the scaffold, the install, the design, the landing copy, auth, one entity and the seeds, and then the scorer starts the servers and a second agent. The three builds take about one hour, and one Claude build cost $6.24 (`docs/research/0014-research-agent-bench-v0-9-0-2026-11-20.md`), so a release run costs about $18.

The three builds test almost the same path: the 15 modules of `MVP_MODULES` in `scripts/scaffold-check.ts`. Only `teams`, `multitenant` and `payment` differ between briefs. About 45 of the 64 modules under `modules/` get no agent test, and the bar table in `scripts/agent-bench/score.ts` checks the same MVP lines for every brief, so a brief can pass when the agent wired its extra module badly.

Releases change many modules and base skills. From `git diff --name-only` between tags: v0.9.0 to v0.10.0 changed 55 modules and 4 base skill files, v0.10.0 to v0.11.0 changed 31 and 7, v0.11.0 to v0.12.0 changed 0 and 6, v0.12.0 to v0.13.0 changed 26 and 1, and v0.13.0 to v0.14.0 changed 22 and 0. A rule that runs work for every changed path therefore runs almost everything, so each stage below has a narrow trigger.

The goal behind the request: know, for each release, that an agent that reads only a Saasaloy project can find the right module for an owner's need and wire it in, for every module, without paying for three full builds.

Target: one release benchmark run stays under 30 minutes of wall time and under $10 of agent cost, and every module under `modules/` appears in at least one selection case (proposed and accepted by the owner on 2026-12-07; baseline about 60 minutes, about $18 and about 19 of 64 modules, from reports 0014 to 0016).

## Design decisions (settled)

| Decision | Resolution |
|----------|-----------|
| Shape of the benchmark | Three stages. Stage 1, selection: one agent call for each affected case that names the modules and env keys for a need. Stage 2, wiring: a short agent task on a prebuilt base project, for at most 6 changed modules. Stage 3, spine: one from-scratch interview build, only when a spine file changed. Owner pick on 2026-12-07. |
| Budget | Under 30 minutes wall time and under $10 agent cost for one release run. Owner pick on 2026-12-07. |
| Vendor providers | Selection plus static checks. The agent must pick the right provider module and set `<CAP>_PROVIDER` and the provider's env keys. The scorer checks `saasaloy.json`, `packages/env/.env.example` and the provider row. No network call and no vendor account. Owner pick on 2026-12-07. |
| Spine trigger (grill Q2, asked) | A `SPINE_SKILLS` list in `scripts/bench-gate.ts`, beside `UNATTENDED_CLI_CONTRACT`: the base skills `saasaloy-setup`, `saasaloy-build`, `saasaloy-feature`, `saasaloy-landing-copy` and `saasaloy-design`, plus the contract files. A change to any other base skill runs no spine build. A module change never runs a spine build. The spine builds one brief, the one with the oldest spine result in `docs/research/`. |
| Agent-facing change (grill Q1, asked) | A change to a module's `skills/`, its `files/`, or a descriptor field other than a version pin. A pin-only diff changes only versions in `dependencies` or `requires`. A module whose `dependsOn` names a module with an agent-facing change counts as changed too. |
| Wiring selection (grill Q1, asked) | `--wire changed --max 6` is the release default. It orders the changed modules by: never wired in any report first, then the largest agent-facing diff. The modules over the limit wait for a later release, and the report lists them. `--wire all` and `--wire <case-id>...` run by hand. |
| Wiring history (grill Q15, defaulted) | The scorer reads the wiring tables of earlier `docs/research/` bench reports to find modules never wired. No new state file. |
| Selection trigger (grill Q13, Q18, asked) | `--select changed` is the release default. It runs the cases whose expected modules had an agent-facing change. It runs all cases when a file in `SELECT_ALL_PATHS` changed: `packages/cli/templates/base/AGENTS.md`, `packages/cli/templates/base/_agents/skills/saasaloy-setup/`, the root `llms.txt` and `packages/cli/src/commands/list.ts`. `--select all` runs a full sweep by hand. The report lists which cases ran and why. |
| Selection model (grill Q3, asked) | The spine's model: Claude `opus` at medium effort through `scripts/agent-bench/agents/claude.ts`. `--agent` overrides it, as it does now. |
| Single or batched selection calls (grill Q10, defaulted) | One call for each case. Phase 3 records the cost of each case. Batch only when a measured release run goes over budget, and then as a new plan change. |
| What the selection agent reads (grill Q5, defaulted) | The project files of a copy of the golden base, with `saasaloy` on PATH and no hint to use it. The stage tests discovery as a real owner's agent does it. |
| Runtime proof (grill Q4, asked) | An optional `probe` field in a case: `{ "run": "<command>", "expect": "<substring>" }`, run against the task's dev servers. v1 probes go on the local-provider cases of `storage`, `ai`, `queue` and `kv`. Other cases use the static checks and `pnpm check`. |
| Unit of a selection case | One case for each capability need, not one for each module. A case names the need in the owner's words, never the module name, and lists the expected modules and env keys. Provider cases name the vendor, because an owner who wants SES says so. |
| Coverage rule | A test fails when a module under `modules/` appears in no case's expected set, in the same way `scripts/env-presets.test.ts` guards presets. A new module cannot ship without a case. |
| Base project for stages 1 and 2 | A script builds a golden base with no agent: `saasaloy init`, `add` of `MVP_MODULES`, install, `db:generate`, `env:setup`. It reuses the steps of `scripts/scaffold-check.ts`. It is cached by a hash of the CLI build, the base template and `modules/`. Each task gets its own copy. |
| Fixture entity (grill Q9, defaulted) | None in v1. The needs are written about users and organizations. A fixture comes in only when a case cannot be written without one. |
| Database for parallel copies (grill Q6, defaulted) | One Postgres container for the whole run and one database for each task, through `db:setup --server` and `SCAFFOLD_DATABASE_SERVER`, which `scripts/scaffold-check.ts` already supports. |
| Concurrency (grill Q7, defaulted) | 6 selection calls and 2 wiring tasks at a time. The box has 6 cores and 11 GB of RAM, with 8 GB available, and a wiring task starts dev servers. |
| Limit for one wiring task (grill Q8, defaulted) | One agent call with a 20-minute timeout. A task that reaches the limit gets FAIL with "stopped at limit". |
| Where the agent runs | Inside a copy of the golden base, so the agent reads the project's own `AGENTS.md` and skills. The isolation of `scripts/agent-bench.ts` stays: the runs folder outside the repo, `cleanEnv`, `GIT_CEILING_DIRECTORIES`, the port block. |
| Reuse of scorer code | Stage 2 reuses `run`, `portBusy`, `pickBlock`, `killStrays`, `stopAllGroups` and the agent adapters in `scripts/agent-bench/agents/`. The MVP bar and `scoreRun` stay for the spine build only. |
| Brief mode (grill Q12, defaulted) | Remove brief mode (`--brief` without `--interview`). No gate reads it, and report 0005 keeps its evidence. |
| ADR (grill Q11, defaulted) | Phase 5 writes an ADR with `domainkit` for the new report rule, because it changes what the release preflight reads. |
| Tests for the new code (grill Q17, defaulted) | `node --test` beside the source, as `scripts/agent-bench/*.test.ts` does now, with `scripts/agent-bench/fake-agent.ts` in place of a real agent. |
| Outward actions (grill Q19, defaulted) | Commit and push this plan straight to `main`. File no issues during the grill. `issuekit` files the phases as the next step. |

## Approach

Three stages replace three full builds. Stage 1 asks the cheap question where discovery can have changed: does the agent find the module? Stage 2 asks the expensive question for a limited set of changed modules: does the agent wire it? Stage 3 keeps one end-to-end proof of the setup interview, and runs only when the setup path changed.

The approach reuses:

- `scripts/scaffold-check.ts` for the golden base steps, `MVP_MODULES` and the shared database server.
- `scripts/bench-gate.ts` for the changed paths since the last tag and for the report rules, which change in Phase 5.
- `scripts/agent-bench/harness.ts` for `cleanEnv`, `pickBlock`, `runIdOf`, `selectAgent`, `totals` and `formatHeader`.
- `scripts/agent-bench/agents/claude.ts` and `codex.ts` for the agent calls, and `fake-agent.ts` for the tests.
- `scripts/agent-bench/score.ts` and `agent-use.ts` for the process control and the spine scoring.
- The `dependsOn` field of each `modules/*/registry-item.json` for changed dependents.

Rejected alternatives, one line each:

- One merged brief: cuts cost by about two thirds but keeps coverage near 19 modules.
- Wiring tasks only, no selection stage: proves wiring but costs a task for each of 64 modules on a full sweep.
- Selection only: covers every module for little cost but never proves that the agent wires a module.
- A wiring task for every changed module: 20 to 55 tasks in a typical release.
- Sonnet for selection with an Opus retry: lower cost, but the owner chose the spine's model for accuracy.

### Phase 1: selection cases and the coverage test

- Add `scripts/agent-bench/cases/<capability>.json`. Each case holds an id, the need in the owner's words, the expected modules, the expected `<CAP>_PROVIDER` value when one applies, the expected env keys, and an optional `probe`.
- Write one case for each core capability with its local provider, and one case for each vendor provider. Add probes to the local-provider cases of `storage`, `ai`, `queue` and `kv`.
- Add `scripts/agent-bench/cases.test.ts`. It fails when a module under `modules/` appears in no case, when a case names a module that does not exist, and when a need sentence contains the name of an expected module.

Done when: the cases test passes with every one of the 64 modules covered, the test fails when a fixture adds a module folder with no case, and the owner approves the need sentences in the review of the Phase 1 PR.

### Phase 2: the golden base builder

- Add `scripts/agent-bench/golden.ts`. It builds the base project in the runs folder with the scaffold check's steps and no agent, and it commits the result on `main` in the project's own git.
- Cache the base by a hash of the CLI build, `packages/cli/templates/base/` and `modules/`. A second call with the same hash reuses it.
- Start one Postgres container for the run. Give each task a copy with its own database through `db:setup --server`, and its own `node_modules` from an offline install from the shared pnpm store.

Done when: a first build passes `pnpm check` in the base, a second call with no change reuses the cache and prints the hash, and two copies pass `pnpm check` at the same time with separate databases and no network access.

### Phase 3: the selection stage

- Add `--select [changed|all|<case-id>...]` to `scripts/agent-bench.ts`. Each case runs one agent call in a copy of the golden base, with the need sentence and an instruction to answer in a fixed format: one `MODULES:` line and one `ENV:` line, with no file change.
- Compute `changed` from the agent-facing changes since the last tag and from `SELECT_ALL_PATHS`.
- Run up to 6 cases at a time.
- Score each case: PASS when the named modules equal the expected set and the env keys include the expected keys. The table records each case, why it ran, its verdict, the turns and the cost.

Done when: `node --test` passes with the fake agent for a correct answer, a wrong module, a missing env key and a changed file; a unit test shows that a pin-only diff selects no case and a change to `llms.txt` selects all cases; and one real run of `--select all` writes `select.md` with one row and one cost for each case.

### Phase 4: the wiring stage

- Add `--wire [changed|all|<case-id>...]` and `--max <n>`, with `changed` and `--max 6` as the release default. Order the changed modules as the design decisions say, and list the modules over the limit in the report.
- Each task runs in its own copy of the golden base, as one agent call with a 20-minute timeout. The agent gets the need sentence and the instruction to build it and pass `pnpm check`. Run up to 2 tasks at a time.
- Score each task with uniform checks: `saasaloy.json` holds the expected modules, `pnpm check` passes, the expected `<CAP>_PROVIDER` value and env keys are in `packages/env/.env.example`, and nothing was pushed. Vendor providers stop at these static checks.
- Run the case's `probe` when it has one, with the dev servers on the task's port block.

Done when: `node --test` passes with the fake agent for a wired task, a task that skips `add`, a task with a red `pnpm check`, a failed probe and a task that reaches the timeout; a unit test shows the order of `--wire changed --max 6`; and one real run for three cases (one local with a probe, one vendor, one with no probe) writes `wire.md`.

### Phase 5: the gate, the spine trigger and the report

- Change `scripts/bench-gate.ts`. Add `SPINE_SKILLS` and `SELECT_ALL_PATHS`. A release needs a selection result for each case that `--select changed` picks, a wiring result for each module that `--wire changed --max 6` picks, and a spine result for one brief only when a spine file changed.
- Pick the spine brief by rotation: the brief with the oldest spine result in `docs/research/`.
- Add `--release`, which runs the stages that the gate asks for, in one command, and writes one `report.md` with a header (revision, time, cost for each stage) and the tables.
- Remove brief mode.
- Write the ADR for the new report rule with `domainkit`.
- Update `CONTRIBUTING.md` "The agent benchmark", the comment at the top of `scripts/agent-bench.ts`, and `scripts/release-preflight.test.ts`. Run `pnpm docs:generate` and `pnpm docs:stale`.

Done when: the repo's done-gate passes, and the preflight test shows that a release with only a module change asks for selection and wiring and no spine build, and that a release with only a `saasaloy-deploy` change asks for nothing.

### Phase 6: the first full run and the target

Attended: the maintainer starts the run, because it spends agent usage.

- Run `node scripts/agent-bench.ts --release --agent claude` at the current `main`.
- Run `--select all` and `--wire all` once, apart from the release run, to set a full baseline for every module.
- Copy the reports into `docs/research/` with the next serials and commit them on `main`.

Done when: the release run finishes in under 30 minutes of wall time and under $10 of reported agent cost, every case has a selection row in the full baseline, and the report records the time and cost of each stage.

## Open questions

- What a case does when its module has no local provider and no vendor account works, beyond the static checks. Revisit after Phase 6 shows which cases are weak.
- Whether the full sweep (`--select all`, `--wire all`) needs a regular schedule, for example once every few releases. Phase 6 measures its cost first.

## Non-goals

- Live calls to a vendor with a test account. Vendor providers stop at selection and static checks.
- Running the benchmark in CI. It stays on demand on a box with the agent's CLI and credentials.
- Blocking a release on a benchmark result. The preflight still only warns.
- A new scaffold or smoke check. `pnpm scaffold:check` and `pnpm release:smoke` keep the deterministic build checks.
- Changes to the base skills or the module skills to make the agent pass. A gap the benchmark finds becomes its own issue.
