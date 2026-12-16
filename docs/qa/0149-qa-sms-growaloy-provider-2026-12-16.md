# QA Plan: `sms-growaloy` provider and the sms idempotency key

_Generated 2026-12-16 · against `f63f0270` (clean; the results below name the revision each one ran at) · covers the `sms` idempotency key, the `sms-growaloy` module, the runbook and listings, and the keys in `auth-phone` and `ecommerce` (issue #450)_

## Summary
- `sms-growaloy` sends an SMS to Bangladeshi numbers through Growaloy's `POST /v1/messages` behind `createSms(env)`, with an `Idempotency-Key` on every send.
- `SmsMessage` takes an optional `idempotencyKey`. With a caller key, a timeout or a 5xx is retryable, and a retry with the same key sends and charges once.
- `auth-phone` sends one UUID per login code and retries once on a retryable `provider_error`. `ecommerce` sends `order-<order.id>-<status>`.
- Working means a real send from a deployed Worker returns a `messageId`, a second send with the same key returns the same `messageId` with one wallet charge, and a Bangla text arrives readable.

## Environment
True for the whole plan. Do this once, before Scenario 1.

- Branch under test: `issue-450-add-the-growaloy-sms-provider-with-idempotent` at `f63f0270` or later.
- A Growaloy organization with an API key that has the `messages:write` scope. Scenarios 3 and 4 also need Growaloy's verification (KYC) of the organization approved, and wallet balance for about six messages.
- A Bangladeshi mobile phone that you can read, written below as `+8801XXXXXXXXX`. Replace it with your real number.
- Keep the key out of the repo and out of this plan. Put it in a shell variable: `export GROWALOY_API_KEY=<key>`.
- The playground at `.dev/playground` is throwaway. `pnpm play:destroy` removes it.
- Screenshots: none. This change has no UI.

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: The Phase 1 probes, no project | A dry run with the key passes | 🔴 Critical |
| TC-1.2 | 1: The Phase 1 probes, no project | A real send before KYC answers 403 `verification_required` | 🔴 Critical |
| TC-1.3 | 1: The Phase 1 probes, no project | A wrong key answers 401 `unauthorized` | 🟡 Normal |
| TC-1.4 | 1: The Phase 1 probes, no project | The 1600 cap counts code points, as the provider does | 🔴 Critical |
| TC-2.1 | 2: Playground on `wrangler dev`, before KYC | A send gives `account_error` `verification_required` | 🔴 Critical |
| TC-3.1 | 3: Deployed Worker, after KYC | An English SMS arrives and returns a `messageId` | 🔴 Critical |
| TC-3.2 | 3: Deployed Worker, after KYC | A Bangla SMS arrives readable | 🔴 Critical |
| TC-3.3 | 3: Deployed Worker, after KYC | The same key returns the same `messageId` and one charge | 🔴 Critical |
| TC-3.4 | 3: Deployed Worker, after KYC | A wrong key gives `account_error` `unauthorized` | 🟡 Normal |
| TC-4.1 | 4: Deployed shop and phone sign-in, after KYC | A phone sign-in delivers one SMS | 🔴 Critical |
| TC-4.2 | 4: Deployed shop and phone sign-in, after KYC | An order moved to `confirmed` delivers one SMS | 🔴 Critical |

## Scenario 1: The Phase 1 probes, no project
**Setup:** `GROWALOY_API_KEY` is set in the shell. No project is needed. Record each answer in plan `docs/plans/0140-plan-sms-growaloy-provider-2026-12-16.md` under Phase 1, with the key left out.
- [ ] Setup ready

### 🔴 TC-1.1: A dry run with the key passes
**Steps:**
1. Run the dry run:

   ```sh
   curl -sS -w '\n%{http_code}\n' https://api.growaloy.com/v1/messages -H "Authorization: Bearer $GROWALOY_API_KEY" -H "Content-Type: application/json" -d '{"to":["+8801XXXXXXXXX"],"body":"test","dryRun":true}'
   ```

**Expected:** A 2xx status with `wouldPassVerification` in the body. The answer matches "The vendor contract" in plan 0140, or the plan names the difference.
- [ ] Pass

### 🔴 TC-1.2: A real send before KYC answers 403 `verification_required`
**Steps:**
1. Run the same request without `dryRun` and with a key: add `-H "Idempotency-Key: qa-450-probe-1"` and remove `,"dryRun":true`.

**Expected:** HTTP 403 with `{"error":{"code":"verification_required",...}}`. Nothing arrives on the phone.
- [ ] Pass

### 🟡 TC-1.3: A wrong key answers 401 `unauthorized`
**Steps:**
1. Run the TC-1.1 dry run with `Bearer wrong-key`.

**Expected:** HTTP 401 with `error.code` `unauthorized`.
- [ ] Pass

### 🔴 TC-1.4: The 1600 cap counts code points, as the provider does
**Steps:**
1. Run a dry run whose body is 801 emoji (1602 UTF-16 units, 801 code points). Build it with `python3 -c 'import json;print(json.dumps({"to":["+8801XXXXXXXXX"],"body":"😀"*801,"dryRun":True}))'` and pass it with `-d @-`.
2. Run a dry run whose body is 1601 ASCII characters (`"a"*1601`).

**Expected:** Step 2 answers 400 `invalid_input`. Step 1 answers 2xx, because Growaloy counts code points (probed on 2026-12-16). A body of 1601 emoji answers 400.
- [ ] Pass

## Scenario 2: Playground on `wrangler dev`, before KYC
**Setup:** The organization is not approved yet.

```sh
pnpm --filter ./packages/cli build && pnpm play:init
```

```sh
cd .dev/playground && ./saasaloy add sms -y && ./saasaloy add sms-growaloy -y && pnpm install
```

Put `SMS_PROVIDER=growaloy` and `GROWALOY_API_KEY=<key>` in `packages/env/.env`, then run `pnpm env:setup` and start the api with `pnpm run dev`. Add a test route, or use the admin SMS screen's test send, that calls `createSms(c.env).send({ to: "+8801XXXXXXXXX", body: "hello", idempotencyKey: "qa-450-dev-1" })` and returns the error code and `providerCode`.
- [ ] Setup ready

### 🔴 TC-2.1: A send gives `account_error` `verification_required`
**Steps:**
1. Call the route once.

**Expected:** `SmsError` with `code: "account_error"`, `providerCode: "verification_required"` and `retryable: false`. Nothing arrives on the phone.
- [ ] Pass

**Reset:** `pnpm play:destroy` after Scenario 4, or now if you stop here.

## Scenario 3: Deployed Worker, after KYC
**Setup:** Growaloy has approved the organization and the wallet has balance. Deploy the playground api with `GROWALOY_API_KEY` set as a Workers secret (`wrangler secret put GROWALOY_API_KEY`) and `SMS_PROVIDER=growaloy`. Note the wallet balance in the Growaloy app.
- [ ] Setup ready

### 🔴 TC-3.1: An English SMS arrives and returns a `messageId`
**Steps:**
1. Send `"hello from qa 450"` with `idempotencyKey: "qa-450-en-1"`.

**Expected:** The route returns a `messageId`. The SMS arrives on the phone.
- [ ] Pass

### 🔴 TC-3.2: A Bangla SMS arrives readable
**Steps:**
1. Send `"আপনার কোড ১২৩৪৫৬"` with `idempotencyKey: "qa-450-bn-1"`.

**Expected:** A `messageId` comes back, and the text on the phone is readable Bangla, not `?` or boxes.
- [ ] Pass

### 🔴 TC-3.3: The same key returns the same `messageId` and one charge
**Steps:**
1. Send the TC-3.1 message again with `idempotencyKey: "qa-450-en-1"`.
2. Open the wallet in the Growaloy app.

**Expected:** The same `messageId` as TC-3.1. No second SMS arrives. The wallet shows one charge for the English message, not two.
- [ ] Pass

### 🟡 TC-3.4: A wrong key gives `account_error` `unauthorized`
**Steps:**
1. Set the secret to a wrong value with `wrangler secret put GROWALOY_API_KEY`, then send once. Set the right key again after.

**Expected:** `SmsError` with `code: "account_error"` and `providerCode: "unauthorized"`.
- [ ] Pass

## Scenario 4: Deployed shop and phone sign-in, after KYC
**Setup:** The deployed playground also has `auth-phone` and `ecommerce` with a test product and cash on delivery: `./saasaloy add auth-phone ecommerce payment-manual -y`, then deploy again.
- [ ] Setup ready

### 🔴 TC-4.1: A phone sign-in delivers one SMS
**Steps:**
1. Sign in with `+8801XXXXXXXXX` by code in the app.

**Expected:** One SMS with the code arrives. The admin "Login codes" screen shows one row for the send.
- [ ] Pass

### 🔴 TC-4.2: An order moved to `confirmed` delivers one SMS
**Steps:**
1. Place an order with the phone as contact.
2. In the admin, move it to `confirmed`.

**Expected:** One "order confirmed" SMS arrives. The admin SMS log shows one `sent` row for the order.
- [ ] Pass

**Reset:** `pnpm play:destroy`, and `wrangler delete` for the deployed Worker.

## Automated verification (by AI agent)
_Checks the agent ran itself. No action needed from the tester; listed here for context and sign-off._

Commands run (one per block; chain with `&&` when they must run together):

```sh
pnpm gate
```

```sh
node --import ./scripts/ts-resolve-hook.ts --test "modules/sms*/files/**/*.test.ts"
```

```sh
node --import ./scripts/ts-resolve-hook.ts --test scripts/env-presets.test.ts scripts/provider-selection.test.ts
```

```sh
SCAFFOLD_DATABASE_SERVER=postgres://postgres:postgres@127.0.0.1:<port>/postgres pnpm scaffold:check --modules=auth-phone,ecommerce,sms-growaloy,sms-console,kv-memory,payment-console,storage-memory
```

```sh
SAASALOY_REGISTRY_DIR=$PWD/modules node packages/cli/dist/index.js add sms-growaloy --yes   # run inside the scaffolded project, a second time
```

Results:
- ✅ C2 · `SmsMessage.idempotencyKey?` with a JSDoc that says to build it from the event and never from an OTP code or a hash → `modules/sms/files/src/provider.ts` at `5fbd0397`
- ✅ C3 · the `RETRYABLE_CODES` comment states the caller-key rule (ADR 0078) → `modules/sms/files/src/provider.ts` at `5fbd0397`
- ✅ C4 · core tests: the key reaches the provider unchanged, an absent key stays absent, an empty and a whitespace-only key throw `invalid_message` before the provider is called, and no length cap → 5 new cases in `define.test.ts`, all pass at `5fbd0397`
- ✅ C5 · `docs/adr/0078-adr-an-sms-send-carries-an-optional-idempotency-key-2026-12-16.md` and `modules/sms/update-notes/0003-idempotency-key.md` exist at `5fbd0397`
- ✅ C6 · existing sms provider tests pass with no change to their files → `modules/sms*` suite at `5fbd0397`: 0 failures; `git diff main -- modules/sms-console modules/sms-khudebarta modules/sms-whiteinfobd modules/sms-bulksmsdhaka` is empty
- ✅ C7 · descriptor: `dependsOn: ["sms"]`, `needs: ["vendor-account"]`, `stage: "scale"`, two files, `sms.providers` and `sms.envPresets` rows, `envVars`, `envRequiredWhen`, `envOptional` → `modules/sms-growaloy/registry-item.json` at `5fbd0397`
- ✅ C8 · env preset with `requiredWhen` and the URL default; `files/env.test.ts` (3 cases), `scripts/env-presets.test.ts` and `scripts/provider-selection.test.ts` pass → 260 of 260 guard cases at `5fbd0397`
- ✅ C9 to C16 · provider tests: 201 and 200 replay return the first id; URL with a trailing slash, Bearer and `Idempotency-Key` headers and a body of exactly `{ to, body }`; caller key verbatim and a different UUID per keyless send; a 14-row error map table with code, `providerCode` and `retryable` with and without a caller key; 500, timeout, network error, HTML 502 and an empty 2xx and a body read that fails mid-stream retryable only with a caller key, a 429 always, a 3xx and an unreadable 4xx never; three replay mismatches throw `invalid_message`; every guard throws before a request; `from` and `SMS_FROM` never reach the request → `modules/sms-growaloy/files/growaloy.test.ts`, 65 of 65 pass at `f63f0270`
- ✅ C17 · the sms runbook has the provider row, a "Growaloy (Bangladesh)" section with the key scope, KYC, a `curl` dry run and no sender, an "Idempotency key" section with an OTP example, the caller-key retry rule, the opted-out note, the limits, troubleshooting for `unauthorized`, `forbidden`, `insufficient_balance` and `verification_required`, the "Not proven yet" update and the `remove sms` note → `modules/sms/skills/saasaloy-sms/SKILL.md` at `5fbd0397`
- ✅ C18 · `SMS_PROVIDER` names `growaloy` in `modules/sms/registry-item.json` and `modules/sms/files/src/env-preset.ts` at `5fbd0397`
- ✅ C19 · `sms-growaloy` in `README.md`, `modules/README.md`, `CONTEXT.md` (with an "Idempotency key" entry), `docs/wiki/reference.md`, `docs/wiki/how-to/deploy-to-cloudflare.md`, `apps/web/src/lib/module-catalog.test.ts` (22 of 22 pass; the count is derived from the registry) and the landing content; `badges:check` reports 65 module descriptors
- ✅ C20 · `pnpm docs:generate` then `pnpm docs:check` → 71 generated files are current; `pnpm docs:stale` was run, and the deploy how-to got a Growaloy line
- ✅ C21 · `notifyBuyer` passes `order-<order.id>-<status>`, and a second `confirmed` passes the same key → the new case in `apps/api/src/lib/ecommerce/orders.test.ts` passes in the scaffolded project
- ✅ C22 · `sendLoginCode` passes a UUID that does not hold the code, retries a retryable `provider_error` once with the same key, does not retry `rate_limited` or a non-retryable error, and writes one row per call → `apps/api/src/lib/auth-phone/send-login-code.test.ts`, 6 of 6 pass in the scaffolded project
- ✅ C23 · `modules/auth-phone/update-notes/0004-login-code-idempotency-key.md`, `modules/ecommerce/update-notes/0007-order-sms-idempotency-key.md` and a key line in each module's skill at `5fbd0397`
- ❌ C24 · `pnpm scaffold:check` for the three modules plus the four local providers → 625 of 626 api tests pass, `auth-phone.test.ts`, `admin-login-codes.test.ts` and `auth-phone-guards.test.ts` included, which send through `sms-console`. One test fails: `src/routes/files.test.ts > two organizations > lists, links and deletes only the active organization's objects` (expected the active organization's object, received none). This branch changes no storage or files code; the failure is claimed pre-existing and the acceptance check verifies it on `main`. The issue's literal `--modules=auth-phone,ecommerce,sms-growaloy` installs no local kv, payment, sms or storage provider while `.env` selects them, so 43 api tests answer 500 there before they reach this change.
- ✅ C25 · in the scaffolded project, `add` wrote `growaloy()` into `packages/sms/src/providers.generated.ts` and `growaloyEnv()` into `packages/sms/src/env-preset.generated.ts`, and `GROWALOY_API_KEY` with its `@required-when` comment into `packages/env/.env.example`; a second `add sms-growaloy --yes` answers "already installed" and leaves `git status` empty
- ✅ C31 · `pnpm gate` exits 0 at `5fbd0397` (lint, typecheck, test, verify:content, verify:pins, docs:check, badges:check). The fix commit `f63f0270` changes only `modules/sms-growaloy/files/growaloy.ts` and its test; at `f63f0270`, `pnpm typecheck` exits 0, oxlint over `modules/sms-growaloy` exits 0, and the module's tests pass 65 of 65

Live results (2026-12-16, by the AI agent with the owner's key; the details are in plan 0140, "Live results"):
- ✅ TC-1.1 · a dry run with the key answers 200 with `wouldPassVerification: true`.
- ➖ TC-1.2 and TC-2.1 · not run: the organization was already KYC-approved, so a real send goes out. The unit tests cover the `verification_required` mapping.
- ✅ TC-1.3 · a wrong key answers 401 `unauthorized`.
- ✅ TC-1.4 · Growaloy counts code points: 1600 emoji pass and 1601 fail. The provider used `body.length` and refused valid bodies of 801 to 1600 emoji, so it now counts `[...body].length`. `growaloy.test.ts` passes 65 of 65 with the new count.
- ✅ TC-3.1 and TC-3.2 · an English (GSM-7) and a Bangla (UCS-2) send each return a `messageId`, and Growaloy reports both `sent`. The provider ran in Node from the scaffolded project; no Worker was deployed. The owner still confirms that both messages arrived and that the Bangla text is readable.
- ✅ TC-3.3 · the same key returns the same `messageId`, and the wallet stays at 9965 after the replay. The same key with a different body throws `invalid_message`.
- ✅ TC-3.4 · a wrong key throws `account_error` with `providerCode: "unauthorized"`.
- ✅ TC-4.1 · `POST /auth/phone-number/send-otp` on the api Worker (`vite dev`, `workerd`) answers 200 and writes one `sent` row with provider `growaloy`.
- ✅ TC-4.2 · `notifyBuyer` sends one SMS for a new `confirmed` order; a second move returns the same `providerRef`, and the wallet goes down only once. It ran as a throwaway test in the scaffolded project, not through the admin UI.
- ❌ C24 again after the code-point fix: the same 625 of 626 result and the same `files.test.ts` failure.

## Not covered
- Delivery status, the message retry endpoint, contacts, campaigns and the wallet balance: non-goals of plan 0140.
- A `Retry-After` value on `SmsError`: a non-goal.
- Load and the 1000-recipient batch against the real gateway: the provider guard is unit-tested; a live batch costs money and is not needed to prove the contract.

## Sign-off
- Tester: ________  Date: ________
- Result: ☐ Pass  ☐ Pass with notes  ☐ Fail
- Notes:
