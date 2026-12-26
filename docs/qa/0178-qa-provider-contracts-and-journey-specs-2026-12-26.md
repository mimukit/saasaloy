# QA Plan: provider contract suites, the nightly full run and journey specs

_Generated 2026-12-26 · against `d0663a3d` (clean) · covers issue #245, plan 0080 Phases 8 to 10_

## Summary

- Each provider of `email`, `kv`, `logger`, `payment`, `queue`, `sms` and `storage` passes one shared suite, and a provider on HTTP also runs once in `workerd`.
- Each feature module ships its own browser journey, and a nightly job runs them all.
- A project with testing off gets none of these files.

## Baseline

| | On `origin/main` | After |
|---|---|---|
| Contract suites | 1 (`kv`), its three provider tests in no project | 7, with 23 provider modules calling one |
| HTTP provider files that run in `workerd` | 0 | 11 |
| Browser spec files | 10 | 16 |
| `pnpm test:modules`, Vitest part | 17.8 s, 2,295 tests | 21.3 s, 2,544 tests |
| `pnpm verify:e2e` | 6 modules | 23 modules, 29 tests, 101 s |

## Automated verification (by AI agent)

Every database run used its own Postgres container on port 55245. No check called a vendor.

| # | Check | Result |
|---|-------|--------|
| A1 | `pnpm test:modules`: 2,544 pass on Vitest, 117 on `node:test` | ✅ |
| A2 | `scripts/contract-faults.test.ts`: 80 planted faults, each one fails the case it names, 5 s | ✅ |
| A3 | A form-encoded email provider and a query-string sms provider pass the suites. Both failed one case before the fix | ✅ |
| A4 | An owner-written provider in a real project: with `redirect: "error"` it passes in Node and fails "sends" in `workerd` | ✅ |
| A5 | `payment-bkash` and `payment-sslcommerz` against a stub that answers 307: before the fix the other host got the request, after it that host gets nothing | ✅ |
| A6 | `storage-cloudflare`: an R2 failure in `workerd` has no `code` and ends in `(10024)`. The provider now answers with that code | ✅ |
| A7 | `POST /subscription/checkout` with a blank `SUBSCRIPTION_APP_URL`: 500 before, 200 after | ✅ |
| A8 | The live case of `kv-upstash` is skipped with no secret, and runs when both keys are set (pointed at a closed local port) | ✅ |
| A9 | `scaffold:check --all`: both projects of 66 modules pass `pnpm check`, 137 s and 158 s | ✅ |
| A10 | `scaffold:check` on the MVP modules passes, 75 s | ✅ |
| A11 | `CI=true pnpm verify:e2e`: `add e2e` writes every spec, and 29 tests pass against the built apps | ✅ |
| A12 | `CI=true pnpm verify:e2e --core`: 17 tests pass, 87 s | ✅ |
| A13 | Testing off: 0 new files and 0 new dependencies with 13 modules added. `saasaloy testing tests-after` then writes 19 | ✅ |
| A14 | `update` of a full project made from `main`: no conflict, and the three moved specs stay | ✅ |
| A15 | `update` on copies of `primeshopr`, `workaloy` and `growaloy`: exit 3. The markers are in files those projects had already changed, and no owner file has the name of a new spec | ✅ |
| A16 | Lint, typecheck, CLI tests, scripts, base, tooling, content, pins, docs, badges | ✅ |

## Not covered / needs human judgment

- [ ] A real bKash or SSLCOMMERZ sandbox. The redirect fix assumes that neither gateway answers its API with a 3xx.
- [ ] A real R2 failure in production. The code format comes from `workerd` and Cloudflare's documentation.
- [ ] The nightly workflow on `main`. Its `deps` job is red until the 63 stale pins are updated.
- [ ] The new tests inside the three owner projects. Run `pnpm test` after the first update of one.

## Overall result

- [ ] Pass
- [ ] Fail
- [ ] Partial
