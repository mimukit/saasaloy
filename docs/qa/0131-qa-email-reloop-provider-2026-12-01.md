# QA Plan: email-reloop provider

_Generated 2026-12-01 · against `e63a49ea` (clean) · covers the `email-reloop` module, its tests, and the email docs that name it_

## Summary
- `email-reloop` sends mail through Reloop, hosted or self-hosted, when `EMAIL_PROVIDER=reloop`.
- Working means one real message reaches an inbox, and the runbook tells a developer how to set it up.

## Environment
True for the whole plan. Do this once, before Scenario 1.

- Branch under test: `issue-407-add-the-reloop-email-provider-module` at `e63a49ea`.
- A Reloop account with a verified sending domain and an `rl_...` API key. Scenario 2 needs it. Scenario 1 does not.
- Screenshots: none. The change has no UI.

Build the CLI and make a clean playground:

```sh
pnpm play:reset
```

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: Repo checkout, no vendor account | The Reloop runbook is clear and correct | 🟡 Normal |
| TC-2.1 | 2: Playground with email-reloop and a Reloop key | One real message reaches an inbox | 🟢 Low |

## Scenario 1: Repo checkout, no vendor account

**Setup.** No setup is necessary.

- [ ] Setup complete

### TC-1.1: The Reloop runbook is clear and correct  ·  🟡 Normal

**Goal.** A developer can set up Reloop, hosted or self-hosted, from the skill alone.

**Steps**

1. Open `modules/email/skills/saasaloy-email/SKILL.md` and read the section "Reloop: the setup runbook".
   - [ ] The steps for the domain, the key and `RELOOP_API_URL` are complete and in a sensible order
     - the self-hosting step says to give the origin only, with no path
     - the `replyTo` rule example agrees with how Reloop treats a parent domain
   - [ ] The error paragraph agrees with the mapping table in `modules/email-reloop/files/reloop.ts`

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

## Scenario 2: Playground with email-reloop and a Reloop key

**Setup.** Run once, for every case in this scenario.

1. Add the module to the playground.

   ```sh
   cd .dev/playground && ./saasaloy add email-reloop --yes
   ```

2. Set `EMAIL_PROVIDER=reloop`, `EMAIL_FROM` on your verified domain, and `RELOOP_API_KEY` in `packages/env/.env`.

   ```sh
   pnpm env:setup
   ```

- [ ] Setup complete

### TC-2.1: One real message reaches an inbox  ·  🟢 Low

**Goal.** The payload that the tests pin is the payload that Reloop accepts.

**Steps**

1. Start the API and trigger a send that uses the welcome template, for example the waitlist confirm or the password reset flow.
   - [ ] The message arrives in the inbox with the subject, the HTML body and a plaintext part
2. Find the returned `messageId` in the API log, then find the same id in the Reloop dashboard email log.
   - [ ] The id in the log matches the Reloop email log id

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _Plan 0129 Phase 4 owns the real sends for all three new providers. Skip this case when no Reloop account is available._

**Reset.** Make a clean playground again.

```sh
pnpm play:reset
```

## Automated verification (by AI agent)
_Checks the agent ran itself. No action needed from the tester; listed here for context and sign-off._

Commands run (one per block; chain with `&&` when they must run together):

```sh
pnpm test:modules
```

```sh
pnpm test:scripts
```

```sh
pnpm lint
```

```sh
pnpm docs:check
```

```sh
pnpm play:reset && cd .dev/playground && ./saasaloy add email-reloop --yes
```

```sh
cd .dev/playground && ./saasaloy add email-reloop --yes && git status --short
```

```sh
grep -c "email-reloop" README.md modules/README.md
```

- ✅ `pnpm test:modules` at `e63a49ea` → exit 0, 1758 tests, 0 fail. The `reloop:` suite pins every Reloop code (`bad_request`, `unauthorized`, `payment_required`, `forbidden`, `not_found`, `conflict`, `payload_too_large`, `validation_error`, `rate_limited`, `internal_error`, `service_unavailable`), the status fallbacks, the `errors[]` detail, the payload body and headers, and the `id` read (C3).
- ✅ `reloop: request failures` · "refuses a plain-HTTP RELOOP_API_URL that is not loopback" → `EmailError` with "must use HTTPS", 0 `fetch` calls (C4).
- ✅ `reloop: request failures` · "throws before the request when RELOOP_API_KEY is unset" → `EmailError("provider_error")` naming `RELOOP_API_KEY`, 0 `fetch` calls (C5).
- ✅ Each new test went red under a deliberate break of its mapping, the `id` read, the `errors[]` detail, the HTTPS rule and the `reply_to` key, and green again after the break was reversed.
- ✅ `pnpm test:scripts` at `e63a49ea` → exit 0, 1073 tests, 0 fail, including `scripts/env-presets.test.ts`.
- ✅ `pnpm lint` at `e63a49ea` → exit 0 on all four passes.
- ✅ `pnpm docs:check` at `e63a49ea` → exit 0; `docs/wiki/generated/` matches the descriptors.
- ✅ First `add email-reloop` on a clean `.dev/playground` → `packages/email/src/providers.generated.ts` holds `import { reloop } from "./providers/reloop"` and `[reloop()]`; `packages/env/.env.example` holds `# @required-when EMAIL_PROVIDER=reloop` above `RELOOP_API_KEY=`, and `RELOOP_API_URL=` under "Blank on purpose: this key may stay empty." (C1).
- ✅ Second `add email-reloop` → "Nothing to do · email-reloop is already installed", and `git status --short` in the playground is empty (C2).
- ✅ `grep -c "email-reloop"` → `README.md:1`, `modules/README.md:1` (C8).
- ✅ The skill runbook names `RELOOP_API_URL` for self-hosting (line 239) and the `replyTo` domain rule (line 243) (C6, text present; TC-1.1 judges the content).

## Not covered / needs human judgment
- A real send through Reloop. It needs a vendor account, and plan 0129 Phase 4 owns it. TC-2.1 is optional here.
- The `sender_not_verified` mapping for Reloop. Plan 0129 Phase 4 records the real response first.
- `saasaloy remove email-reloop`. It runs the same render path as every provider, and the issue does not ask for it.

## Overall result
_Tick one when you finish the run, or skip the ticks. Report each failure in the agent session or as a PR comment, and the agent records it here._

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
