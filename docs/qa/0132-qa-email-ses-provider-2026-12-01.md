# QA Plan: email-ses provider module

_Generated 2026-12-01 · against `f04332a1` (clean) · covers issue #408, the `email-ses` provider module, its env preset and its docs_

## Summary
- `email-ses` lets a project send mail through Amazon SES v2 when `EMAIL_PROVIDER=ses`.
- Working means a signed `SendEmail` request goes out once, and each SES failure maps to one `EmailError` code.

## Environment
True for the whole plan. Do this once, before Scenario 1.

- Branch under test: `issue-408-add-the-amazon-ses-email-provider-module` at `f04332a1`.
- An AWS account with SES, a domain you control, and the AWS console.
- A playground project made from this worktree. `.dev/playground` is the declared throwaway target, and `pnpm play:reset` rebuilds it.
- No screenshots: the change has no UI.

Launch with:

```sh
pnpm play:reset && cd .dev/playground && ./saasaloy add email-ses --yes
```

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: Playground with email-ses, no AWS keys | The runbook is enough to set up SES | 🟡 Normal |
| TC-2.1 | 2: SES identity verified, sandbox account | A real send reaches the inbox | 🔴 Critical |

## Scenario 1: Playground with email-ses, no AWS keys

**Setup.** Run once, for every case in this scenario.

1. Open the email skill that the add wrote into the playground.

```sh
cd .dev/playground && less .agents/skills/saasaloy-email/SKILL.md
```

- [ ] Setup complete

### TC-1.1: The runbook is enough to set up SES  ·  🟡 Normal

**Goal.** A developer with no SES history can follow the runbook to a working configuration.

**Steps**

1. Read the section "Amazon SES: the setup runbook".
   - [ ] Each step names a console path that exists in the current AWS console
     - Identities → Create identity
     - Account dashboard → Request production access
     - IAM → Users, and the inline policy
   - [ ] The IAM policy allows `ses:SendEmail` only, and the text is clear about the region rule

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** Nothing to reset.

## Scenario 2: SES identity verified, sandbox account

**Setup.** Run once, for every case in this scenario.

1. Verify a domain identity in SES, and verify one recipient address while the account is in the sandbox.
2. Create the IAM user and access key from the runbook.
3. Write the keys into the playground env and set up each service.

```sh
cd .dev/playground && ./saasaloy env && pnpm env:setup
```

- [ ] Setup complete

### TC-2.1: A real send reaches the inbox  ·  🔴 Critical

**Goal.** A signed request from the Worker delivers one message with both parts.

**Steps**

1. Set `EMAIL_PROVIDER=ses` and `EMAIL_FROM` to an address on the verified domain. Send the welcome template once from a route that calls `createEmail(c.env).send(...)`.
   - [ ] The message arrives once, in the verified recipient's inbox
     - the subject and the HTML body render
     - the plain-text part exists in the raw source
     - the returned `messageId` matches the `Message-ID` SES reports
2. Send once more to an unverified recipient.
   - [ ] The caller gets `EmailError` with code `provider_error`, `providerCode` `MessageRejected`, and `retryable` false

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** Delete the IAM access key when you finish, then rebuild the playground.

```sh
pnpm play:reset
```

## Automated verification (by AI agent)
_Checks the agent ran itself. No action needed from the tester; listed here for context and sign-off._

Commands run (one per block; chain with `&&` when they must run together):

```sh
node --import ./scripts/ts-resolve-hook.ts --test "modules/email-ses/files/**/*.test.ts"
```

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
pnpm --filter @saasaloy/web test
```

```sh
pnpm docs:check
```

```sh
pnpm deps:check
```

```sh
pnpm play:reset && cd .dev/playground && ./saasaloy add email-ses --yes
```

```sh
cd .dev/playground && git add -A && ./saasaloy add email-ses --yes && git diff --name-only
```

```sh
cd .dev/playground && pnpm -r --filter @repo/email --filter @repo/api run typecheck
```

```sh
cd .dev/playground/apps/api && npx wrangler deploy --dry-run --outdir ../../../dry
```

```sh
grep -c "email-ses" README.md modules/README.md
```

- ✅ C3 · "signs a POST to the regional SendEmail endpoint" passes: the `authorization` header matches `^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/<date>/eu-west-1/ses/aws4_request`, and `redirect` is `error`. The real `aws4fetch` 1.0.20 signed it.
- ✅ C4 · "makes exactly one fetch call on a 503" passes: one request, `retryable` true.
- ✅ C5 · 38 of 38 `email-ses` tests pass at `f04332a1`: the payload mapping (`Content.Simple`, UTF-8 parts, `ReplyToAddresses` omitted when unset), four refused and three accepted region values, the three missing-key guards, the 13-row error table from the header, the body `__type` and `code` fallbacks, and the fetch failure and timeout paths.
- ✅ The tests fail when the code breaks: no region check fails 4 tests, signing as `s3` fails 1, a retryable `LimitExceededException` fails 1, a second fetch on error fails 17, a dropped recipient fails 1, a wrong header parse fails 8.
- ✅ C7 · `pnpm test:modules` → exit 0, 1763 pass, 0 fail, at `f04332a1`.
- ✅ C7 · `pnpm test:scripts` → exit 0, 1073 pass, 0 fail, at `f04332a1`. This includes `scripts/env-presets.test.ts`, so the descriptor and the preset agree.
- ✅ C7 · `pnpm lint` → exit 0 at `f04332a1`.
- ✅ `pnpm --filter @saasaloy/web test` → exit 0, 114 pass, after the fix round updated the two tests that pin the provider count (`module-catalog.test.ts`, `docs-blocks.test.ts`). At `f04332a1` CI failed these two tests, because the first run of this plan did not run the web suite.
- ✅ C7 · `pnpm docs:check` → exit 0 at `f04332a1`.
- ❌ C7 · `pnpm deps:check` → exit 1, "156 pending — run pnpm deps:update". `origin/main` at `a5b57104` gives the same exit and count. The output does not name `aws4fetch`. This failure is pre-existing.
- ✅ C1 · `saasaloy add email-ses` in `.dev/playground` → `providers.generated.ts` holds `import { ses } from "./providers/ses"` and `[ses()]`. `packages/env/.env.example` has `# @required-when EMAIL_PROVIDER=ses` above `SES_ACCESS_KEY_ID`, `SES_REGION` and `SES_SECRET_ACCESS_KEY`. `packages/email/package.json` has `"aws4fetch": "1.0.20"`.
- ✅ C2 · A second `add` prints "Nothing to do · email-ses is already installed". A third `add` on a fully staged tree leaves 0 changed files.
- ✅ The playground typecheck of `@repo/email` and `@repo/api` → exit 0.
- ✅ C8 · `wrangler deploy --dry-run` → exit 0. With a throwaway import of `@repo/email` in the playground API, the bundle holds `outbound-emails` (1 match) and `AWS4-HMAC-SHA256` (3 matches), so the provider and the signer bundle for Workers. The import was removed after the check.
- ✅ C9 · `grep -c "email-ses"` → `README.md` 1, `modules/README.md` 1.
- ✅ C6 · The `saasaloy-email` skill has "Amazon SES: the setup runbook" with identity verification, the production access (sandbox exit) request, and an IAM inline policy with `"Action": "ses:SendEmail"` only.

### Browser checks
_None. The change has no UI._

## Not covered / needs human judgment
- A real send through SES. The tests stub `fetch`, and plan Phase 4 records the real responses.
- The `sender_not_verified` match for the sandbox `MessageRejected` message. Plan Phase 4 adds it.
- Accessibility, performance and usability: the change has no UI.

## Overall result
_Tick one when you finish the run, or skip the ticks. Report each failure in the agent session or as a PR comment, and the agent records it here._

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
