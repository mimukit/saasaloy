---
title: The queue handler reads the main queue only
---

## What update does

`packages/queue/src/providers/cloudflare.ts` now checks which queue a batch comes from. It handles `<project>-jobs` and leaves every other queue to your own handler sets. Before, it also took the batches of `<project>-jobs-dlq` when the same Worker consumed that queue, so it sent dead letters around in a loop or ran failed jobs again.

## What update merges

The provider file, if you edited it. Your edits stay.

## What you do

Nothing, if `apps/api/wrangler.jsonc` still names the queues `<project>-jobs` and `<project>-jobs-dlq`.

If you renamed one of them, do this before you deploy. With a renamed main queue the handler otherwise skips every job, and Cloudflare removes the skipped messages from the queue.

1. Read the `queue` name of the `JOBS` producer in `apps/api/wrangler.jsonc`.
2. Set `MAIN_QUEUE` in `packages/queue/src/providers/cloudflare.ts` to that name.
3. If your dead-letter queue is not that name plus `-dlq`, set `DEAD_LETTER_QUEUE` in the same file too.

If you added a `queues` filter to `apps/api/src/worker.ts` as a workaround, you can remove it.

## Verify

```sh
grep -n '_QUEUE =' packages/queue/src/providers/cloudflare.ts
grep -n '"queue":' apps/api/wrangler.jsonc
```

`MAIN_QUEUE` is the queue of the `JOBS` producer, and `DEAD_LETTER_QUEUE` is the queue of the `JOBS_DLQ` producer.
