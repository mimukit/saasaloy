---
title: The queue handler reads the main queue only
---

## What update does

`packages/queue/src/providers/cloudflare.ts` now checks which queue a batch comes from. It handles `<project>-jobs` and leaves every other queue to your own handler sets. Before, it also took the batches of `<project>-jobs-dlq` when the same Worker consumed that queue, so it sent dead letters around in a loop or ran failed jobs again.

## What update merges

The provider file, if you edited it. Your edits stay.

## What you do

Nothing, if `apps/api/wrangler.jsonc` still names the queue `<project>-jobs`.

If you renamed that queue, do this before you deploy. Otherwise the handler skips every job, and Cloudflare removes the skipped messages from the queue.

1. Read the `queue` name of the `JOBS` producer in `apps/api/wrangler.jsonc`.
2. Set `MAIN_QUEUE` in `packages/queue/src/providers/cloudflare.ts` to that name.
3. If your dead-letter queue is not that name plus `-dlq`, set `DEAD_LETTER_QUEUE` in the same file too.

If you added a `queues` filter to `apps/api/src/worker.ts` as a workaround, you can remove it.

## Verify

```sh
grep -n 'MAIN_QUEUE =' packages/queue/src/providers/cloudflare.ts
grep -n -- '-jobs' apps/api/wrangler.jsonc
```

Both print the same main queue name.
