# QA Plan: Agent benchmark module coverage

_Generated 2026-12-08 · updated 2026-12-08 · against `79ea6a9c` (clean) · covers issue #431 Phases 1 to 5: the selection cases, the golden base, the selection stage, the wiring stage, and the release gate_

## Summary
- The agent benchmark tests module selection for every module, wires a limited set of changed modules, and runs one spine build only when a spine file changed.
- Working means every module has a selection case, each stage scores the agent's work correctly, and the release preflight asks only for the results that the changed paths need.

## Environment
True for the whole plan. Do this once, before Scenario 1.

- Branch: `issue-431-cover-every-module-in-the-agent-benchmark-at-a` at `79ea6a9c` or later.
- The box has Docker, the `claude` CLI signed in, and about 2 GB of free disk for the runs folder.
- The runs folder is `~/.cache/saasaloy-bench`, outside the repo.
- Scenarios 2 and 3 spend agent usage on the Claude account. The unattended run did not start them.

Build the CLI once:

```sh
pnpm --filter saasaloy build
```

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: The PR diff in review | The need sentences read like an owner | 🔴 Critical |
| TC-2.1 | 2: A built CLI and a Claude login | A full selection sweep writes one row and one cost for each case | 🔴 Critical |
| TC-3.1 | 3: A built CLI and a Claude login | Three wiring tasks write `wire.md` | 🔴 Critical |
| TC-4.1 | 4: `main` after the merge | The first release run meets the time and cost target | 🟡 Normal |

## Scenario 1: The PR diff in review

**Setup.** Run once, for every case in this scenario.

1. Open the case files under `scripts/agent-bench/cases/` in the PR diff.

- [ ] Setup complete

### TC-1.1: The need sentences read like an owner  ·  🔴 Critical

**Goal.** Each need sentence says what an owner wants, so the selection stage tests discovery and not name matching.

**Steps**

1. Read the `need` of each case in the 16 case files.
   - [ ] Each need reads like a real owner's request, in plain words
     - the need does not hint at the module name with a near synonym
     - a vendor case names the vendor, because an owner who wants that vendor says so
     - the four probed needs (`storage-local`, `ai-local`, `queue-local`, `kv-local`) name the status route and its text in a natural way
2. Compare the `modules` and `env` lists of some cases with what you expect an agent to answer.
   - [ ] The expected modules and env keys are the correct answer for the need

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** No reset. The case reads files only.

## Scenario 2: A built CLI and a Claude login

**Setup.** Run once, for every case in this scenario.

1. Make sure no other benchmark run uses the box.

- [ ] Setup complete

### TC-2.1: A full selection sweep writes one row and one cost for each case  ·  🔴 Critical

**Goal.** The selection stage runs every case against a real agent and records a verdict and a cost for each case.

**Steps**

1. Run the full selection sweep.

   ```sh
   node scripts/agent-bench.ts --select all --agent claude
   ```

   - [ ] The run ends and prints the path of `select.md`
2. Open `select.md` from the path the run printed.
   - [ ] The table has one row for each of the 52 cases, and each row has a cost
   - [ ] Each FAIL row names a cause you agree is the agent's error, not a wrong case
3. Run `docker ps`.
   - [ ] No benchmark container is still running

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** Delete the run folders that the run printed, when you do not keep them.

## Scenario 3: A built CLI and a Claude login

**Setup.** Run once, for every case in this scenario.

1. Make sure no other benchmark run uses the box.

- [ ] Setup complete

### TC-3.1: Three wiring tasks write `wire.md`  ·  🔴 Critical

**Goal.** The wiring stage wires a local case with a probe, a vendor case, and a case with no probe, and scores each one.

**Steps**

1. Run the three wiring tasks.

   ```sh
   node scripts/agent-bench.ts --wire storage-local storage-r2 user-attachments --agent claude
   ```

   - [ ] The run ends and prints the path of `wire.md`
2. Open `wire.md` from the path the run printed.
   - [ ] The table has three rows, each with a time, turns and a cost
   - [ ] The `storage-local` row shows the probe result, and a FAIL detail names a real cause
3. Run `docker ps` and look for dev servers on the task ports.
   - [ ] No container and no dev server is still running

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** Delete the run folders that the run printed, when you do not keep them.

## Scenario 4: `main` after the merge

**Setup.** Run once, for every case in this scenario.

1. Check out `main` with this change merged.

- [ ] Setup complete

### TC-4.1: The first release run meets the time and cost target  ·  🟡 Normal

**Goal.** One release run stays under 30 minutes of wall time and under $10 of agent cost (issue Phase 6).

**Steps**

1. Run the release benchmark.

   ```sh
   node scripts/agent-bench.ts --release --agent claude
   ```

   - [ ] The report header shows under 30 minutes and under $10 in total, with a time and a cost for each stage
2. Copy the report into `docs/research/` with the next serial.
   - [ ] The release preflight reads the report as the covering result

   ```sh
   pnpm release:preflight
   ```

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _At `87a06e88` no module, spine or select-all file changed since v0.14.0, so `--release` asks for nothing. Run this case on the first release that changes a module._

**Reset.** No reset.

## Automated verification (by AI agent)
_Checks the agent ran itself. No action needed from the tester; listed here for context and sign-off._

Commands run (one per block; chain with `&&` when they must run together):

```sh
pnpm gate
```

```sh
node --import ./scripts/ts-resolve-hook.ts --test scripts/agent-bench/cases.test.ts
```

```sh
node --import ./scripts/ts-resolve-hook.ts --test scripts/agent-bench/changes.test.ts
```

```sh
node --import ./scripts/ts-resolve-hook.ts --test scripts/agent-bench/select.test.ts
```

```sh
node --import ./scripts/ts-resolve-hook.ts --test scripts/agent-bench/wire.test.ts
```

```sh
node --import ./scripts/ts-resolve-hook.ts --test scripts/agent-bench/golden.test.ts
```

```sh
node --import ./scripts/ts-resolve-hook.ts --test scripts/release-preflight.test.ts
```

```sh
node scripts/agent-bench/golden.ts --copies 2 --runs ~/.cache/saasaloy-bench-431
```

```sh
node scripts/agent-bench.ts --release --agent "node scripts/agent-bench/fake-agent.ts" --runs ~/.cache/saasaloy-bench-431 --no-build
```

```sh
node scripts/agent-bench.ts --select all --wire all --no-build
```

- ✅ `pnpm gate` at `79ea6a9c` → exit 0 (lint, typecheck, test, verify, docs:check, badges:check)
- The stage test results below ran at `87a06e88`. The fix commit `79ea6a9c` changes only the signal handler in `scripts/agent-bench/golden.ts`, and `pnpm gate` at `79ea6a9c` runs every one of these tests again.
- ✅ cases test → 15 pass: all 64 module folders covered; a fixture folder with no case fails `loadCases`; a case that names a missing module fails; a need that names an expected module fails; probes on `storage`, `ai`, `queue` and `kv` local cases
- ✅ changes test → 12 pass: a pin-only descriptor diff selects no case; an `llms.txt` change selects every case; a skill change selects its dependsOn dependents
- ✅ select test → 12 pass: with the fake agent, a correct answer passes, and a wrong module, a missing env key and a changed file fail; the report has one row and one cost for each case
- ✅ wire test → 13 pass: with the fake agent, a wired task passes, and a skipped `add`, a red `pnpm check`, a failed probe and the timeout ("stopped at limit") fail; `--wire changed --max 6` orders never-wired modules first, then the largest diff, and lists the rest as waiting
- ✅ golden test → 18 pass
- ✅ release-preflight test → 73 pass: a module-only release asks for selection and wiring and no spine build; a `saasaloy-deploy`-only release asks for nothing; the spine brief is the one with the oldest spine result
- ✅ golden copies → exit 0: "reusing the base 39146f3e96e85a15" and "hash 39146f3e96e85a15" with no change; two copies made with databases `product_dev_bench_copy_1` and `product_dev_bench_copy_2`, both `pnpm check` exit 0 with overlapping runs and an offline install; `docker ps` empty afterwards
- ✅ `--release` with the fake agent → exit 0, "selection: 0 case(s), wiring: 0 module(s), spine: none", "nothing to run; no report written", because nothing changed since v0.14.0
- ✅ `--select all --wire all` → exit 2, "--select and --wire are separate runs; choose one"
- ✅ interrupt during a stage (fix for acceptance blocker B1, at `79ea6a9c`) → a script starts the real Postgres container, registers the stage handler, tracks a detached `sleep 300`, and sends itself SIGINT: "stopped saasaloy-bench-pg-…", exit 130, the child is stopped, and `docker ps` is empty
- ✅ brief mode → `scripts/agent-bench/prompt.md` and `briefs/*/brief.md` are deleted; ADR `docs/adr/0074-adr-a-release-reads-selection-wiring-and-spine-results-from-the-agent-benchmark-2026-12-08.md` exists

## Not covered / needs human judgment
- Live calls to a vendor are a non-goal. Vendor cases stop at the static checks.
- The real agent runs (Scenarios 2, 3 and 4) spend agent usage, so the unattended run left them for the maintainer.
- The wiring scorer reads the `<CAP>_PROVIDER` value from `packages/env/.env`, not from `packages/env/.env.example` as the plan says, because the generated `.env.example` holds every value blank. The owner must confirm this rule.

## Overall result
_Tick one when you finish the run, or skip the ticks. Report each failure in the agent session or as a PR comment, and the agent records it here._

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
