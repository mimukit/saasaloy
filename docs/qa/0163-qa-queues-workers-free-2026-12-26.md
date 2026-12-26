# QA Plan: Cloudflare Queues on Workers Free

_Generated 2026-12-26 · against `bc11f473` (clean) · covers issue #417_

## Summary
- The `queue-cloudflare` descriptor, the `saasaloy-queue` skill, the wiki and the landing copy say that Workers Free includes Cloudflare Queues.
- Working means: no shipped or reader-facing text asks for a paid plan, and each limit matches Cloudflare's own pages.

## Environment
No environment is necessary. The change is text, one descriptor value and one test. There are no manual cases and no screenshots.

## Automated verification (by AI agent)
_The agent ran these checks. The tester does nothing._

```sh
pnpm lint && pnpm verify:content && pnpm verify:pins && pnpm docs:check && pnpm badges:check
```

```sh
pnpm typecheck && pnpm test
```

```sh
pnpm scaffold:check
```

- ✅ C1 · descriptor → `needs` is `[]`, and the description names the Workers Free plan. The new case in `packages/cli/src/lib/queue-cloudflare-module.test.ts` failed before the fix and passes after it.
- ✅ C2, C3 · each number in the skill → matches the [Queues pricing](https://developers.cloudflare.com/queues/platform/pricing/), [Queues limits](https://developers.cloudflare.com/queues/platform/limits/) and [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) pages and the [2026-02-04 changelog entry](https://developers.cloudflare.com/changelog/post/2026-02-04-queues-free-plan/), read 2026-12-26.
- ✅ C4 · `pnpm docs:check` → 73 generated files are current.
- ✅ C5 · site landing copy → only `email-cloudflare` needs a paid Workers plan.
- ✅ C6 · search for "paid" near "queue", without the dated records → no text says that Queues needs a paid plan.
- ✅ Gate → every step passes. The first `pnpm test` run on this commit had one 5-second timeout in `apply-run.test.ts` while a scaffold check and lint used the same machine. The complete rerun is green.
- ✅ `pnpm scaffold:check` at the first commit of the branch → a fresh project with 15 modules passes `pnpm check`. The later commit changes only the queue skill, its generated page and a test comment, and that project installs no `queue`.

## Not covered / needs human judgment
- No deploy to a real Workers Free account was made in this run.
- Cloudflare does not say whether a queue created on Workers Free gets the longer default retention after an upgrade. The skill names the command that sets it.

## Overall result
- [x] Pass: every automated check passed
