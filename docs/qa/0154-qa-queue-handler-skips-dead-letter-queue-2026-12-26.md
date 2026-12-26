# QA Plan: queue handler skips the dead-letter queue

_Generated 2026-12-26 · against `f26591c6` plus text corrections · covers issue #420_

## Summary
- The `queue-cloudflare` handler skips `<project>-jobs-dlq` and runs the jobs of every other queue.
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

- ✅ Provider tests, `pnpm test:modules` → pass. They cover the scaffolded dead-letter queue (skipped), an extra job queue `<project>-jobs-otp` (runs), a renamed main queue (runs), and a wrapped message on a renamed dead-letter queue (not sent again, not settled, one warning).
- ✅ Update path → a project made with the modules of `eb52751f`, with an extra job queue and a dead-letter consumer added, got the fix from `saasaloy update --yes`. The update changed `packages/queue/src/providers/cloudflare.ts` with no conflict and no hand edit.
- ✅ That project's own `worker.ts`, bundled and run in Node with stub messages, with the skill's example as the second handler set. The example also took the renamed dead-letter queue for this run.

  | Batch | Old provider | New provider |
  |---|---|---|
  | main queue | runs, acks | runs, acks |
  | extra job queue `<project>-jobs-otp` | runs, acks | runs, acks |
  | renamed main queue | runs, acks | runs, acks |
  | main queue, unknown job | sends to `JOBS_DLQ` | sends to `JOBS_DLQ` |
  | dead-letter queue, wrapped message | ❌ sends to `JOBS_DLQ` again | ✅ only the example handler settles it |
  | dead-letter queue, plain message | ❌ runs the job again | ✅ only the example handler settles it |
  | renamed dead-letter queue, wrapped message | ❌ sends to `JOBS_DLQ` again | ✅ one warning, only the example handler settles it |
  | renamed dead-letter queue, plain message | runs the job again | runs the job again, a known limit that the skill states |

- ✅ The skill's example typechecks in that project (`@repo/api` and `@repo/queue`).
- ✅ The scripts of `pnpm gate`, run as two parallel lanes → pass.
- ✅ `pnpm scaffold:check` → pass, on `f26591c6`. Only text and comments changed after it.
- ✅ `pnpm scaffold:check --modules=queue-cloudflare,queue-memory,auth,database-postgres` → pass.

## Not covered / needs human judgment
- No check ran on a deployed Worker with a real queue. The rules for `ack` and `retry` come from the Cloudflare docs.
- A plain `{ job, payload }` dead letter on a renamed dead-letter queue looks the same as a new job. The owner sets `DEAD_LETTER_QUEUE`.

## Overall result

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
