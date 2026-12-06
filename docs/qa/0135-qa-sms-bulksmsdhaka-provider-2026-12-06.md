# QA Plan: `sms-bulksmsdhaka` provider module

_Generated 2026-12-06 · against `5043aa4f` (clean) · covers the `sms-bulksmsdhaka` module, its runbook section and its listings (issue #428)_

## Summary
- `sms-bulksmsdhaka` sends an SMS to a Bangladeshi number through the Bulk SMS Dhaka v2 API behind `createSms(env)`.
- Working means a real send returns a `messageId`, a Bangla text arrives readable, and a wrong key gives `account_error` with `providerCode: "INVALID_API_KEY"`.

## Environment
True for the whole plan. Do this once, before Scenario 1.

- Branch under test: `issue-428-add-the-bulk-sms-dhaka-sms-provider-module` at `5043aa4f` or later.
- A Bulk SMS Dhaka account with an API key, IP whitelisting off, balance for a few messages, and an approved sender id or the non-masking sender `1234`.
- A Bangladeshi mobile phone that you can read, written below as `+8801XXXXXXXXX`. Replace it with your real number.
- The playground at `.dev/playground` is throwaway. `pnpm play:destroy` removes it.
- Screenshots: none. This change has no UI.

Build the CLI and scaffold the playground with sms and the new provider:

```sh
pnpm --filter ./packages/cli build && pnpm play:init
```

```sh
cd .dev/playground && ./saasaloy add sms -y && ./saasaloy add sms-bulksmsdhaka -y
```

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: A real Bulk SMS Dhaka key, no project | The key answers the balance endpoint | 🔴 Critical |
| TC-2.1 | 2: Playground with a real Bulk SMS Dhaka key | A real SMS goes out from `wrangler dev` | 🔴 Critical |
| TC-2.2 | 2: Playground with a real Bulk SMS Dhaka key | A Bangla text arrives readable | 🔴 Critical |
| TC-2.3 | 2: Playground with a real Bulk SMS Dhaka key | A wrong key gives `account_error` `INVALID_API_KEY` | 🔴 Critical |
| TC-2.4 | 2: Playground with a real Bulk SMS Dhaka key | A real SMS goes out from a deployed Worker | 🔴 Critical |
| TC-3.1 | 3: The runbook as a new reader sees it | The Bulk SMS Dhaka runbook section reads correctly | 🟡 Normal |

## Scenario 1: A real Bulk SMS Dhaka key, no project

**Setup.** Put your real key in a shell variable.

```sh
export BSD_KEY=your-real-key
```

- [ ] Setup complete

### TC-1.1: The key answers the balance endpoint  ·  🔴 Critical

**Goal.** The key is valid before any send spends balance.

**Steps**

1. Ask for the balance. This call costs nothing.

   ```sh
   curl -sS -i -H "Authorization: Bearer $BSD_KEY" -H 'accept: application/json' https://bulksmsdhaka.net/api/v2/balance
   ```

   - [ ] The response is HTTP 200 with `"success":true` and a balance
2. Copy the HTTP status and the body into `docs/plans/0132-plan-sms-bulksmsdhaka-provider-2026-12-06.md`.
   - [ ] The plan records the response

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** None.

## Scenario 2: Playground with a real Bulk SMS Dhaka key

**Setup.** Run once, for every case in this scenario. Run each command from `.dev/playground`.

1. Write the env values. Use your real key, and your approved sender id or `1234`.

```sh
printf 'SMS_PROVIDER=bulksmsdhaka\nSMS_FROM=1234\nBULKSMSDHAKA_API_KEY=your-real-key\n' >> packages/env/.env && pnpm env:setup
```

2. Add a probe route at the end of `apps/api/src/index.ts`, before `export default app;`. It is throwaway code.

```ts
import { createSms, SmsError } from "@repo/sms";
app.post("/sms-probe", async (c) => {
  const { to, body } = await c.req.json<{ to: string; body?: string }>();
  try {
    const result = await createSms(c.env).send({ to, body: body ?? "saasaloy bulksmsdhaka probe" });
    return c.json(result);
  } catch (error) {
    if (error instanceof SmsError) {
      return c.json({ code: error.code, providerCode: error.providerCode, retryable: error.retryable, message: error.message }, 502);
    }
    throw error;
  }
});
```

3. Start the api.

```sh
pnpm --filter @repo/api dev
```

4. Read the api port from the dev server output. Write it below as `4000`, and replace it when yours differs.

- [ ] Setup complete

### TC-2.1: A real SMS goes out from `wrangler dev`  ·  🔴 Critical

**Goal.** A send through `createSms(env)` reaches a real Bangladeshi phone and returns a `messageId`.

**Steps**

1. Send the probe. Replace the number with your own.

   ```sh
   curl -sS -X POST http://localhost:4000/sms-probe -H 'content-type: application/json' -d '{"to":"+8801XXXXXXXXX"}'
   ```

   - [ ] The response is `{"messageId":"..."}` with a numeric id as a string
2. Look at the phone.
   - [ ] The text "saasaloy bulksmsdhaka probe" arrives from your sender id
3. Record the status and the `data.status` that the gateway returned in plan 0132.
   - [ ] The plan records the response

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _If the response is `account_error` with `providerCode` `IP_NOT_ALLOWED`, the account has whitelisting on. Record it._

### TC-2.2: A Bangla text arrives readable  ·  🔴 Critical

**Goal.** The provider sends Bangla with no encoding flag, and the phone shows it correctly.

**Steps**

1. Send a Bangla body.

   ```sh
   curl -sS -X POST http://localhost:4000/sms-probe -H 'content-type: application/json' -d '{"to":"+8801XXXXXXXXX","body":"আপনার কোড ১২৩৪৫৬"}'
   ```

   - [ ] The response is `{"messageId":"..."}`
2. Look at the phone.
   - [ ] The text reads "আপনার কোড ১২৩৪৫৬", with no question marks or broken characters
     - A garbled text stops the PR. Send the plan back to a re-grill, as issue #428 says.

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-2.3: A wrong key gives `account_error` `INVALID_API_KEY`  ·  🔴 Critical

**Goal.** A wrong key surfaces as `account_error` with `providerCode: "INVALID_API_KEY"` and is not retryable.

**Steps**

1. Stop the api. Set a wrong key, then start the api again.

   ```sh
   sed -i 's/^BULKSMSDHAKA_API_KEY=.*/BULKSMSDHAKA_API_KEY=wrong-key-for-qa/' packages/env/.env && pnpm env:setup
   ```

   ```sh
   pnpm --filter @repo/api dev
   ```

2. Send the probe.

   ```sh
   curl -sS -X POST http://localhost:4000/sms-probe -H 'content-type: application/json' -d '{"to":"+8801XXXXXXXXX"}'
   ```

   - [ ] The response shows `"code":"account_error"`, `"providerCode":"INVALID_API_KEY"` and `"retryable":false`
   - [ ] No SMS arrives on the phone
3. Record the response in plan 0132.

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-2.4: A real SMS goes out from a deployed Worker  ·  🔴 Critical

**Goal.** A deployed Worker with no fixed egress IP sends a real SMS.

**Steps**

1. Put the real key back. Deploy the playground api with the probe route to a Cloudflare account you own. Set the secret with `wrangler secret put BULKSMSDHAKA_API_KEY`.
2. Send the probe to the deployed URL. Replace the host with your Worker's host.

   ```sh
   curl -sS -X POST https://your-api.your-subdomain.workers.dev/sms-probe -H 'content-type: application/json' -d '{"to":"+8801XXXXXXXXX"}'
   ```

   - [ ] The response is `{"messageId":"..."}`, and the text arrives on the phone
     - A `providerCode` of `IP_NOT_ALLOWED` means the account has whitelisting on. Follow the runbook's "IP whitelist" section and send again.

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _Record the response in plan 0132._

**Reset.** Run after every case above. Delete the deployed Worker in the Cloudflare dashboard, then remove the playground.

```sh
pnpm play:destroy
```

## Scenario 3: The runbook as a new reader sees it

**Setup.** Open `modules/sms/skills/saasaloy-sms/SKILL.md` at the "Bulk SMS Dhaka (Bangladesh)" heading.

- [ ] Setup complete

### TC-3.1: The Bulk SMS Dhaka runbook section reads correctly  ·  🟡 Normal

**Goal.** A developer with no context can set up the provider from the runbook alone.

**Steps**

1. Read the setup steps, the "IP whitelist" section and the provider notes.
   - [ ] The steps are in the order a developer does them, and nothing is missing
   - [ ] The flood-limit note tells an OTP flow clearly what to do

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** None.

## Automated verification (by AI agent)
_Checks the agent ran itself. No action needed from the tester; listed here for context and sign-off._

Commands run (one per block; chain with `&&` when they must run together):

```sh
pnpm gate
```

```sh
node --import ./scripts/ts-resolve-hook.ts --test modules/sms-bulksmsdhaka/files/bulksmsdhaka.test.ts
```

```sh
node --import ./scripts/ts-resolve-hook.ts --test modules/sms-bulksmsdhaka/files/env.test.ts
```

```sh
node --import ./scripts/ts-resolve-hook.ts --test scripts/env-presets.test.ts
```

```sh
pnpm docs:stale
```

```sh
pnpm play:init
```

```sh
cd .dev/playground && ./saasaloy add sms -y && ./saasaloy add sms-bulksmsdhaka -y
```

```sh
cd .dev/playground && ./saasaloy add sms-bulksmsdhaka -y && git status --porcelain
```

```sh
cd .dev/playground && pnpm --filter @repo/sms typecheck && pnpm --filter @repo/api typecheck
```

```sh
pnpm play:destroy
```

- ✅ C1 · descriptor → `dependsOn ["sms"]`, `needs ["vendor-account"]`, `stage "scale"`, targets `@sms/providers/bulksmsdhaka.ts` and `@sms/env/bulksmsdhaka.ts`, tables `sms.providers` and `sms.envPresets`, `envRequiredWhen` on `BULKSMSDHAKA_API_KEY`, `envOptional ["BULKSMSDHAKA_API_URL"]`, `envServices` api only, at `5043aa4f`
- ✅ C2 · `files/env.test.ts` → 3 of 3 pass: blank key passes on `console`, names `BULKSMSDHAKA_API_KEY (sms-bulksmsdhaka)` on `bulksmsdhaka`, defaults the URL to `https://bulksmsdhaka.net`
- ✅ C3 · `scripts/env-presets.test.ts` → 225 of 225 pass, with 6 `sms-bulksmsdhaka` checks
- ✅ C4–C13 · `files/bulksmsdhaka.test.ts` → 49 of 49 pass, covering: integer `message_id` `98765` → `messageId "98765"`; a table of all 19 documented codes plus the batch, routing and one undocumented code, each with code, `providerCode` and `retryable`; only `RATE_LIMITED` and JSON `SERVER_ERROR` retryable, `FLOOD_LIMIT` and a bare HTTP 500 not; HTTP 200 with `success: false` throws; an HTTP 200 HTML page is cut to 200 characters; a no-code error body gives `providerCode "422"`; `+14155550123` in `to[]` gives `invalid_number` with 0 requests; missing sender and missing key with 0 requests; URL `https://relay.example.com/api/v2/sms/send` from a trailing-slash base, `Authorization: Bearer secret-key`, no key in URL or body, `to: "8801712345678"`; two recipients make two requests, a `FLOOD_LIMIT` on the second stops after 2 calls; 302 refused, `TimeoutError` not retryable. Each of 9 semantic breaks in the provider turned at least one test red.
- ✅ C14 · sms runbook → provider table row, `### Bulk SMS Dhaka (Bangladesh)`, `#### IP whitelist`, the retry rule, the flood-limit note, `INVALID_API_KEY`, `IP_NOT_ALLOWED`, `SENDER_NOT_APPROVED` and `FLOOD_LIMIT` troubleshooting lines, and the `remove sms` note each found once
- ✅ C15 · `SMS_PROVIDER` description → names `bulksmsdhaka` in `modules/sms/registry-item.json` and `modules/sms/files/src/env-preset.ts`
- ✅ C16 · listings → `sms-bulksmsdhaka` in `README.md`, `modules/README.md`, `CONTEXT.md`, `docs/wiki/reference.md`, `docs/wiki/how-to/deploy-to-cloudflare.md`, `apps/web/src/lib/module-catalog.test.ts`, the landing content, and `badges.json` at 64 modules; the catalog test passes 18 of 18
- ✅ C17 · `pnpm docs:check` → "70 generated files are current"; `pnpm docs:stale` → "every hand-written page is current"
- ✅ C18 · playground (run by the agent on `.dev/playground` at `5043aa4f`, removed after with `pnpm play:destroy`) → `providers.generated.ts` has `smsProviders = [bulksmsdhaka()]`, `env-preset.generated.ts` has `smsEnvPresets = [bulksmsdhakaEnv()]`, `.env.example` has `BULKSMSDHAKA_API_KEY` under `@required-when SMS_PROVIDER=bulksmsdhaka`; the second `add` prints "sms-bulksmsdhaka is already installed" and leaves `git status --porcelain` empty; `@repo/sms` and `@repo/api` typecheck exit 0
- ✅ C24 · `pnpm gate` at `5043aa4f` exits 0: lint, typecheck, 1120 tests in the last suite and every earlier one, `verify:content`, `verify:pins`, `docs:check` and `badges:check`

## Not covered / needs human judgment
- C19 to C23 need a Bulk SMS Dhaka account, a real phone and a deployed Worker. Scenarios 1 and 2 hold them, and issue #428 says they block the merge.
- Delivery reports, balance in code, the bulk and dynamic endpoints, and `Retry-After` are non-goals of issue #428.
- Performance and concurrency: the provider sends one request after another, and no load test applies.

## Overall result
_Tick one when you finish the run, or skip the ticks. Report each failure in the agent session or as a PR comment, and the agent records it here._

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
