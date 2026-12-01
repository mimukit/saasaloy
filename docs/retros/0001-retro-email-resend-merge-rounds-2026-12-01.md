# Retro: email-resend merge rounds (#406, PR #409)

- Date: 2026-12-01
- Session log: `~/.claude/projects/-home-dev-projects-saasaloy/33e85cc3-16bf-4e0c-bbad-00151f6bac41.jsonl`
- Repo: `mimukit/saasaloy` (public). Start directory: `/home/dev/projects/saasaloy`. Build worktree: `~/worktrees/saasaloy/issue-406-add-the-resend-email-provider-module` (removed after the merge).
- Question: why did PR #409 need two `mergekit fix` rounds, and what change in the merge workflow stops that?

Coverage: the session was read from context plus targeted `grep` over a 640-line, 2.1 MB log (104 user-type entries). It had 3 friction moments with a real cost and 2 dismissed moments. Those moments give 4 candidates.

## Summary

The afkkit run opened PR #409 after it ran only the four gate commands the issue named. CI runs eight steps in its `gate` job and a ninth in `site.yml`. Two steps the run skipped each failed on the new module: the `apps/web` tests in `pnpm test`, and `pnpm badges:check`. The `gate` job stops at the first failing step. So the first CI run showed only the test failure, and the badge failure appeared only after the first fix. Each hidden failure cost one `close` → `fix` → push → CI cycle.

| Rank | Severity | Category | Fix | Target repo | Owner |
|---|---|---|---|---|---|
| 1 👑 | 🔴 High | Automated check | Add one local script that runs the CI `gate` job's steps, and declare it in `AGENTS.md` as the done-gate | mimukit/saasaloy | implementkit |
| 2 | 🔴 High | Skill defect | afkkit and implementkit run the repo's full done-gate even when the issue lists a narrower set of commands | the skills repo for afkkit and implementkit | skillkit |
| 3 | 🟡 Medium | Navigation | Add the three derived artifacts of a new module to the `create-provider` and `create-module` checklists, and derive the `docs-blocks` provider count from the registry | mimukit/saasaloy | implementkit |
| 4 | 🟡 Medium | Skill defect | In `mergekit fix`, run every step of a failed CI job locally, including the steps after the failed one | the skills repo for mergekit | skillkit |

## 1. 👑 No local command mirrors the CI gate

**Moments**

- `…jsonl:200` (afkkit run, gate): the run ran `pnpm test:modules`, `pnpm test:scripts`, `pnpm docs:check` and `pnpm lint`, each into a log, and called the gate green. It never ran `pnpm test`, `pnpm typecheck`, `pnpm verify:content`, `pnpm verify:pins` or `pnpm badges:check`.
- `…jsonl:381`, `:391` (first `close`): CI failed in `remarkDocsBlocks` (`✖ replaces a fence in the registry of the repo, nested ones too`) and in `gives the README's 19 providers and 3 drivers`. Both run in `pnpm test`, through `turbo run test`.
- `…jsonl:491` (second `close`): CI failed on `badges:check: module count is stale. Run \`pnpm badges:generate\` and commit the result.`

**Cost**: two extra `close` → `fix` → push → CI cycles, about 25 tool calls and four user turns. Two CI runs went red.

**Cause**: `.github/workflows/ci.yml` lines 70 to 87 run `lint`, `typecheck`, `test`, `verify:content`, `verify:pins`, `docs:check` and `badges:check`. `package.json` has no script that runs that list. `AGENTS.md` declares no done-gate command. implementkit's done-gate rule says: "A gate command the repo's agent-guide file … declares, such as `make check`, is the done-gate". This repo has no such command, so every agent builds its own list of gate commands, and an agent can leave out a CI step.

**Fix**: add a `gate` script to the root `package.json` that runs the same commands as the CI `gate` job, in the same order: `pnpm lint && pnpm typecheck && pnpm test && pnpm verify:content && pnpm verify:pins && pnpm docs:check && pnpm badges:check`. Add a test in `scripts/` that fails when `ci.yml`'s `gate` job and the script disagree. Then add one pointer line to `AGENTS.md`: "The done-gate is `pnpm gate`. It runs what the CI `gate` job runs." With that line, implementkit, afkkit and mergekit all run the same gate without a change to any skill.

## 2. afkkit takes the issue's command list as the whole gate

**Moments**

- `…jsonl:36` and `:82`: the issue and plan Phase 1 say "Done when: `pnpm test:modules` and `pnpm test:scripts` pass … `pnpm lint` and `pnpm docs:check` pass". The run copied that list into `checks.md` as C5 and ran exactly that list.
- `…jsonl:200`: the run built the module inline and did not invoke implementkit. implementkit's done-gate says "Run the repo's **test** command and its **build / typecheck** command, plus **lint**", which is `pnpm test` and `pnpm typecheck` here. The run did not take that rule, so nothing added the repo's full gate back.

**Cost**: the same two fix rounds as candidate 1. The rounds come from one shared gap. This candidate is the skill half, and candidate 1 is the repo half.

**Cause**: an acceptance criterion that names commands reads like a complete gate. afkkit says implementkit "enforces the repo's own test + build gate", but the run skipped implementkit, and afkkit has no gate step of its own to catch that skip.

**Fix**: in afkkit's Implement step, add one line: "An acceptance criterion that names gate commands adds to the repo's done-gate; it never replaces it. Run the repo's done-gate before the QA plan step." Add a `Done when` check in afkkit step 3 that names the repo's done-gate command and its exit code in `progress.md`. In plankit and issuekit `create`, phrase a gate line as "the repo's done-gate passes" rather than a list of commands. When candidate 1 lands, that phrase means `pnpm gate`.

## 3. A new module changes three derived artifacts that no checklist names

**Moments**

- `…jsonl:391`: `apps/web/src/lib/module-catalog.test.ts:254` hard-codes the README's provider list ("19 providers").
- `…jsonl:381`: `apps/web/src/lib/docs-blocks.test.ts:307-311` hard-codes the count `3` for the email providers.
- `…jsonl:491`: `apps/web/public/badges.json` holds a module count that `pnpm badges:generate` writes.

**Cost**: one fix commit for each of the two hidden failures, and the same edits are now due on PRs #410 and #411.

**Cause**: `CONTRIBUTING.md:742` says to run `pnpm badges:generate` after you add a descriptor. Neither `.agents/skills/create-provider/SKILL.md` nor `.agents/skills/create-module/SKILL.md` mentions it, and neither mentions the two `apps/web` tests. The agent followed `create-provider`, as the issue told it to. The `module-catalog` test is a deliberate guard: the README lists providers by hand. The `docs-blocks` count of `3` guards nothing that the registry does not already state.

**Fix**:
- Add a "After you add or remove a descriptor" list to `create-provider` and `create-module`: `pnpm docs:generate`, `pnpm badges:generate`, and the provider list in `module-catalog.test.ts` together with the README's Modules table.
- Change `docs-blocks.test.ts` to compare the count with the providers the registry declares for `email`, not the literal `3`.
- As an option, let `pnpm docs:generate` also write `badges.json`, so one command refreshes every generated file.

## 4. `mergekit fix` checks only the step that failed

**Moments**

- `…jsonl:409` to `:453` (first `fix` round): the round fixed the two `apps/web` tests and ran `pnpm test`, then pushed. It did not run the `gate` steps after `pnpm test`, because the CI log showed no failure there. Those steps had not run at all: the job stopped at `pnpm test`.
- `…jsonl:511` (second `fix` round): only here did the round read `ci.yml` and see that `badges:check` comes last.

**Cost**: one extra round: a push, a full CI run (about 2 minutes), a `close`, a `fix`, and a second push.

**Cause**: mergekit's `fix` mode gathers "failing checks … with each failing job's name and … its log tail". A failed job's log shows the first failure only. The steps after it are skipped, and the log does not mark them as failures, so the punch list misses them.

**Fix**: add one rule to mergekit `fix` step 1: "For a failed CI job, list the steps after the failed step. Those steps did not run. Run each one locally before the push, as part of the gate." With candidate 1 in place, the rule reduces to running `pnpm gate`.

## Dismissed

- `…jsonl:194` to `:199`: `pnpm lint` failed on `no-loop-func` in the new test. The lint check caught it on the first run, and one edit fixed it. The check worked as intended.
- `…jsonl:429`, `:441`, `:442`: the full local `pnpm test` failed on timeouts and git-identity assertions in `packages/cli/src/commands/init.test.ts` and `apply-run.test.ts`. The same files fail on `main` at `a5b57104` (6 failures), and CI's `suite` passes. This is a local environment cost of about 3 tool calls. It is not part of the merge rounds. If it repeats, record the known local failures in `CONTRIBUTING.md` so the next agent does not have to prove the cause again.
