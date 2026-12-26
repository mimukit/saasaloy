# QA Plan: batch enqueue in the queue capability

_Generated 2026-12-26 · against `4ec00830` (clean) · covers issue #419_

## Summary
- `createQueue(env).enqueueBatch(items)` sends many jobs. `queue-cloudflare` maps it to `sendBatch`; a provider with no batch call gets one `enqueue` per item.
- Working means: nothing is sent when an item is invalid, no call goes over a Cloudflare limit, and a partial failure names the items that are left.

## Environment
No manual environment is necessary. The change has no screen, so there are no manual cases and no screenshots.

## Automated verification (by AI agent)
_The agent ran these checks. The tester does nothing._

```sh
node --import ./scripts/ts-resolve-hook.ts --test "modules/queue*/files/**/*.test.ts"
```

- ✅ C1 · an unknown job or a bad payload in any position → `unknown_job` or `invalid_job`, the item index in the message, and nothing sent.
- ✅ C2 · a provider with `enqueueBatch` gets one call; a provider without it gets one `enqueue` per item, in order.
- ✅ C3 · a provider file with no `enqueueBatch` compiles in strict mode beside both shipped providers, and so does the retry example of the skill.
- ✅ C4 · 250 items → calls of 100, 100 and 50. Five 85 KB bodies with 2-byte characters → calls of 2, 2 and 1.
- ✅ C5 · `queue-memory` runs each item inline and in order, and a failed handler does not stop the next item.
- ✅ C6 · the second of three calls fails → `rate_limited`, `retryable: true`, and `unsent` holds 100 to 249. A second batch with only those items delivers each item once.
- ✅ C7 · an empty list → resolves, and the provider is not called.
- ✅ C8 · item 150 is over 128 KB → `too_large` with nothing sent, although the first chunk was valid. A durable job and a missing binding give the same result.
- ✅ C9 · `delaySeconds` reaches its own message only, and `0` is kept.
- ✅ C10 · both skills describe each point above.
- ✅ An env made with `Object.create`, as growaloy does for its second queue → the batch goes to the replaced `JOBS` binding.

**Real Workers runtime.** A Worker with the real core and provider ran under `wrangler dev` with a local queue and a consumer.

- ✅ 250 small items → 3 `sendBatch` calls. Ten 85 KB items → 4 calls. All 262 messages of the run reached the consumer.
- ✅ A direct `sendBatch` of 101 messages, or of more than 256 KB, fails in the same runtime, so the split is necessary.

**Repository checks.**

- ✅ Every step of `pnpm gate` passes. The test steps ran as separate commands. The CLI suite has 1,495 tests, and the module suite has 2,189, of which 93 cover the queue.
- ✅ `pnpm scaffold:check` → the default fresh project passes. It installs no `queue`.
- ✅ A fresh project with the queue core and both providers → `pnpm check` (typecheck, lint, tests and build) passes. `pnpm scaffold:check --modules=queue-cloudflare,queue-memory` rendered it and then stopped at `pnpm db:setup`, a command that a project with no database module does not have, so the agent ran `pnpm check` in that project by hand.

## Not covered / needs human judgment
- No deploy to a real Cloudflare account was made. The limits come from the [Queues limits](https://developers.cloudflare.com/queues/platform/limits/) page, read 2026-12-26.
- The vendor error code of a real `sendBatch` failure was not seen. An unknown code becomes `provider_error` with `retryable: false`, as for `enqueue`.

## Overall result
- [x] Pass: every automated check passed
