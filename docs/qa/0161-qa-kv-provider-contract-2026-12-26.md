# QA Plan: the kv provider contract and its shared suite

_Generated 2026-12-26 · against `ccb85859` (clean) · covers `maxValueBytes`, the meaning of `limit` and `prefix`, and `kvContract`, issue #172_

## Summary

- A `kv` provider can declare its largest value, and the core refuses a larger one before any call.
- `kv-memory`, `kv-cloudflare` and `kv-upstash` pass one shared suite, and an owner-written provider can call it.
- It works when an older provider with no new field still compiles after `saasaloy update`.

## Test cases

No manual case is left. Every acceptance criterion has a result that a script can assert.

## Automated verification (by AI agent)

### The contract

- ✅ C1 · a provider that declares 10 bytes → an 11-byte value throws `too_large` and reaches no provider. A provider without the field, or with a number over 25 MiB, keeps 25 MiB, and so does one that declares `NaN` (`define.test.ts`).
- ✅ C2 · 25 keys listed with a `limit` of 1, 10 and 5000 → the same 25 keys on all three providers. Without the new cap in `kv-cloudflare`, the 5000 case fails, because Workers KV refuses a limit over 1000.
- ✅ C3 · `KV_KEY_PREFIX=contract:` and a prefix built from `key()` → each provider returns whole keys under the prefix and no other key. A prefix with `*`, `[` and `?` is read as plain text.

### The suite

- ✅ C4 · `pnpm test:tooling` → `kvContract` passes on the three providers: 86 cases pass, and 3 are skipped because each provider has `consume`.
- ✅ C4 · eight faults put into the providers and the core, one at a time → the suite fails on every one. The faults include a missing glob escape, a scan that ends early, a TTL that never ends and a limiter that shares one budget between policies.
- ✅ C5 · in a scaffolded project, a `fetch` provider written by hand, a test file that calls `kvContract("mine", …)` and one recorded 429 → 21 cases pass and 3 are skipped in 3.2 s, with no fake clock. At `b85c2fcd` a `Map` provider passed with only `kvContract("mine", () => mine())`. `typecheck`, `lint:code` and Prettier pass.
- ✅ C6 · that provider has no `maxValueBytes`, and it compiles.
- ✅ C6 · a project made from the modules on `main`, then `saasaloy update` to this branch → 5 files updated, 1 created, no conflict (run at `b85c2fcd`; later edits are inside the same files).

### Repo checks

- ✅ Each part of `pnpm gate` (`lint`, `typecheck`, `test`, `verify:content`, `verify:pins`, `docs:check`, `badges:check`) → exit 0 at `ccb85859`.
- ✅ `pnpm scaffold:check --modules=waitlist,database-postgres,kv,kv-memory,kv-cloudflare,kv-upstash,ratelimit` → exit 0.

## Not covered

- A real Upstash or Workers KV account. The suite runs on stand-ins, and the vendor failures are messages copied from the existing tests and from Miniflare's source.
- Miniflare or the Workers Vitest pool. Issue #245 picks one.
