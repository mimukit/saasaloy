# QA Plan: queue handler reads the main queue only

_Generated 2026-12-26 · against `aef63a8c81d4c278552278373134a6dff71690c8` (clean) · covers issue #420_

## Summary
- The `queue-cloudflare` handler ignores each batch that does not come from `<project>-jobs`.
- Working means: a project can read `<project>-jobs-dlq` in the same Worker, with no loop and no second run of a failed job.

## Environment
No local environment is necessary. TC-1.1 needs a deployed Worker on a paid Cloudflare plan. There are no screenshots, because the change has no screen.

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: Deployed project with `queue-cloudflare` | A dead letter arrives once | 🟡 Normal |

## Scenario 1: Deployed project with `queue-cloudflare`

**Setup.** Follow "Read the dead-letter queue" in the `saasaloy-queue` skill. Then deploy the api Worker.

- [ ] Setup complete

### TC-1.1: A dead letter arrives once  ·  🟡 Normal

**Goal.** The real Cloudflare runtime delivers a dead letter to the project's handler only.

**Steps**

1. Enqueue a job whose handler throws a `QueueError` that is not retryable.
2. Read the Worker logs.

   ```sh
   pnpm --filter @repo/api exec wrangler tail
   ```

   - [ ] Your handler saves the message one time, and the message does not come back

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.**

**Reset.** Remove the test job and deploy again.

## Automated verification (by AI agent)

- ✅ Provider tests, `pnpm test:modules` → pass. The four new tests failed before the fix: a wrapped dead letter, a plain dead letter, a queue of the project's own, and a renamed queue.
- ✅ Update path → a project made with the modules of `eb52751f` got the fix from `saasaloy update --yes`. The update changed the provider file and the skill, with no conflict and no hand edit. `MAIN_QUEUE` rendered as `jobs-app-jobs`, the queue name in `wrangler.jsonc`.
- ✅ Edited `MAIN_QUEUE` → a `git merge-file` run, the merge that `update` uses, kept the edit next to an upstream change. The full `update` command did not run for this case with a release as its base: the local registry has no release history.
- ✅ The generated project's own `worker.ts`, bundled and run in Node with stub messages, with the skill's example as the second handler set:

  | Batch | Old provider | New provider |
  |---|---|---|
  | main queue, good job | runs, acks | runs, acks |
  | main queue, unknown job | sends to `JOBS_DLQ` | sends to `JOBS_DLQ` |
  | dead-letter queue, wrapped message | ❌ sends to `JOBS_DLQ` again | ✅ only the example handler acks it |
  | dead-letter queue, plain message | ❌ runs the job again | ✅ only the example handler acks it |

- ✅ The skill's example typechecks in that project (`@repo/api` and `@repo/queue`).
- ✅ The scripts of `pnpm gate`, run as two parallel lanes → pass. `packages/cli/src/commands/apply-run.test.ts` hit its 5 s limit under a box load above 20, on timeouts only. It passes 24 of 24 with `--testTimeout=60000 --hookTimeout=60000`.
- ✅ `pnpm scaffold:check` → pass, on `4c37fea5`, before the rebase onto two unrelated fixes.
- ✅ `pnpm scaffold:check --modules=queue-cloudflare,auth,database-postgres` → pass.

## Not covered / needs human judgment
- No check ran on a deployed Worker with a real queue.
- The update note did not print in the local update, because the local registry has no release history to compare. The CLI's own tests cover the note selection.

## Overall result

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
