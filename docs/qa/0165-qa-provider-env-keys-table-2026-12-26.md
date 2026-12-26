# QA Plan: Provider conditional env keys in one table-driven test

_Generated 2026-12-26 · against `3dd3ab34d390ab4776b7388286ae0112a5eb50b3` (clean) · covers issue #394_

## Summary

- One test reads every provider descriptor and checks when each vendor key is required.
- It works when a key that is required too often, or never, fails the test and names the module.

## Environment

- Branch under test: `issue-394-check-provider-conditional-env-keys-in-one-table`
- No server, database, credentials or browser is needed. The change touches tests and one skill file.

## Test cases at a glance

There is no manual case. Every pass condition is an assertion that a script evaluates.

## Automated verification (by AI agent)

_Checks the agent ran itself. No action needed from the tester; listed here for context and sign-off._

```sh
node --import ./scripts/ts-resolve-hook.ts --test scripts/provider-env-keys.test.ts
```

```sh
pnpm gate
```

- ✅ C1 · one test covers every provider with conditional keys → 13 modules with 25 conditional keys, plus `storage-cloudflare`, whose four keys are optional
- ✅ C2 · a new provider needs no edit → a throwaway `sms-zzz` module got three cases, and failed when its condition was removed
- ✅ C3 · mutations → 125 of 125 fail the test, each only in the suite of its own module. Each of the 25 keys was mutated five ways: required outright in the preset, required outright in the preset and the descriptor, never required in the preset, never required in both, and conditional on another provider
- ✅ C4 · old assertions → each one is in the table below
- ✅ C5 · no provider descriptor ships an `env.test.ts` → a generated project never received these files and loses nothing
- ✅ C6 · `pnpm gate`, which runs `pnpm test` → exit 0

### Where each old assertion went

| Old assertion | Modules | Now |
|---|---|---|
| Blank vendor keys pass on the local provider | all 13 | table, "needs none of its keys" |
| Blank vendor keys pass on a third provider, or on a list without the vendor | plunk, resend, bkash, sslcommerz | table, same case, run for every other provider |
| The selected vendor names each blank key and its module | all 13 | table, "names every blank key it needs" |
| A list that names the vendor requires its keys | bkash, sslcommerz | table, same case |
| Filled keys pass | plunk, resend, reloop, ses, gateway, three sms modules | table, "passes while" |
| `EMAIL_FROM` is blank on console and required elsewhere | plunk, resend, reloop | `modules/email/files/src/env-preset.test.ts`, and the table |
| The API URL has a default | reloop, bulksmsdhaka, growaloy, whiteinfobd | kept in the module |
| `SES_REGION` format | ses | kept in the module |
| `AI_GATEWAY_HEADERS` format | gateway | kept in the module |

The six kept checks were each broken once, and each one failed. Two wrong `EMAIL_FROM` rules, written into both the preset and the descriptor, fail the new `email` test.

## Not covered / needs human judgment

- A key that a contributor moves to `envOptional`, or deletes, in both the descriptor and the preset passes. The descriptor is then the stated intent.
- `pnpm scaffold:check` did not run. No changed file ships into a project.

## Overall result

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
