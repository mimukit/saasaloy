# QA Plan: `sms-whiteinfobd` provider module

_Generated 2026-12-06 · against `036e4da0` (clean) · covers the `sms-whiteinfobd` module, its runbook section and its listings (issue #426)_

## Summary
- `sms-whiteinfobd` sends an SMS to a Bangladeshi number through the White Info BD gateway behind `createSms(env)`.
- Working means a real send returns a `messageId`, and a wrong key gives `account_error` with `providerCode: "2002"`.

## Environment
True for the whole plan. Do this once, before Scenario 1.

- Branch under test: `issue-426-add-the-white-info-bd-sms-provider-module` at `036e4da0` or later.
- A White Info BD account with an API key, an approved sender id, and a whitelisted or unrestricted caller IP.
- A Bangladeshi mobile phone that you can read, written below as `+8801XXXXXXXXX`. Replace it with your real number.
- The playground at `.dev/playground` is throwaway. `pnpm play:destroy` removes it.
- Screenshots: none. This change has no UI.

Build the CLI and scaffold the playground with sms and the new provider:

```sh
pnpm --filter ./packages/cli build && pnpm play:init
```

```sh
cd .dev/playground && ./saasaloy add sms -y && ./saasaloy add sms-whiteinfobd -y
```

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: Vendor answers recorded in plan 0131 | The vendor answers agree with the code | 🔴 Critical |
| TC-2.1 | 2: Playground with a real White Info BD key | A real SMS goes out from `wrangler dev` | 🔴 Critical |
| TC-2.2 | 2: Playground with a real White Info BD key | A wrong key gives `account_error` `2002` | 🔴 Critical |
| TC-2.3 | 2: Playground with a real White Info BD key | A real SMS goes out from a deployed Worker | 🔴 Critical |
| TC-3.1 | 3: The runbook as a new reader sees it | The White Info BD runbook section reads correctly | 🟡 Normal |

## Scenario 1: Vendor answers recorded in plan 0131

**Setup.** Run once, for every case in this scenario.

1. Send the four Phase 1 questions of issue #426 to White Info BD.
2. Record each answer in `docs/plans/0131-plan-sms-whiteinfobd-provider-2026-12-06.md`.

- [ ] Setup complete

### TC-1.1: The vendor answers agree with the code  ·  🔴 Critical

**Goal.** No vendor answer contradicts a settled decision of plan 0131.

**Steps**

1. Read the answer about the IP whitelist.
   - [ ] The account can drop the whitelist, or the runbook's "Fixed egress IP" section covers the case
2. Read the answer about the HTTP status that comes with an error `code`.
   - [ ] The answer does not need the provider to read `response.ok`
3. Read the answer about `approval`.
   - [ ] A message that waits for approval is still sent later, so `code: 1000` as success stays correct
4. Read the answer about one invalid number in a batch.
   - [ ] The answer does not need a re-grill of the per-recipient loop
     - If the batch response reports a result for each number, open a re-grill before the PR merges.

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** None.

## Scenario 2: Playground with a real White Info BD key

**Setup.** Run once, for every case in this scenario. Run each command from `.dev/playground`.

1. Write the env values. Use your real key and your approved sender id.

```sh
printf 'SMS_PROVIDER=whiteinfobd\nSMS_FROM=YOURSENDER\nWHITEINFOBD_API_KEY=your-real-key\n' >> packages/env/.env && pnpm env:setup
```

2. Add a probe route at the end of `apps/api/src/index.ts`, before `export default app;`. It is throwaway code.

```ts
import { createSms, SmsError } from "@repo/sms";
app.post("/sms-probe", async (c) => {
  const { to } = await c.req.json<{ to: string }>();
  try {
    const result = await createSms(c.env).send({ to, body: "saasaloy whiteinfobd probe" });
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

   - [ ] The response is `{"messageId":"..."}` with a non-empty id
2. Look at the phone.
   - [ ] The text "saasaloy whiteinfobd probe" arrives from your sender id
     - If the vendor holds it for approval, check the White Info BD dashboard and record the wait in Notes.

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _If the response is `account_error` with `providerCode` `2003`, the caller IP is not whitelisted. Record it._

### TC-2.2: A wrong key gives `account_error` `2002`  ·  🔴 Critical

**Goal.** A wrong key surfaces as `account_error` with `providerCode: "2002"` and is not retryable.

**Steps**

1. Stop the api. Set a wrong key, then start the api again.

   ```sh
   sed -i 's/^WHITEINFOBD_API_KEY=.*/WHITEINFOBD_API_KEY=wrong-key-for-qa/' packages/env/.env && pnpm env:setup
   ```

   ```sh
   pnpm --filter @repo/api dev
   ```

2. Send the probe.

   ```sh
   curl -sS -X POST http://localhost:4000/sms-probe -H 'content-type: application/json' -d '{"to":"+8801XXXXXXXXX"}'
   ```

   - [ ] The response shows `"code":"account_error"`, `"providerCode":"2002"` and `"retryable":false`
   - [ ] No SMS arrives on the phone

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-2.3: A real SMS goes out from a deployed Worker  ·  🔴 Critical

**Goal.** A deployed Worker sends a real SMS, which proves the IP whitelist answer or the relay works in production.

**Steps**

1. Put the real key back. Deploy the playground api with the probe route to a Cloudflare account you own. Set the secret with `wrangler secret put WHITEINFOBD_API_KEY`.
2. Send the probe to the deployed URL. Replace the host with your Worker's host.

   ```sh
   curl -sS -X POST https://your-api.your-subdomain.workers.dev/sms-probe -H 'content-type: application/json' -d '{"to":"+8801XXXXXXXXX"}'
   ```

   - [ ] The response is `{"messageId":"..."}`, and the text arrives on the phone
     - A `providerCode` of `2003` means the gateway refused the Worker's IP. Follow the runbook's "Fixed egress IP" section, set `WHITEINFOBD_API_URL`, and send again.

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _Record whether the send needed a relay._

**Reset.** Run after every case above. Delete the deployed Worker in the Cloudflare dashboard, then remove the playground.

```sh
pnpm play:destroy
```

## Scenario 3: The runbook as a new reader sees it

**Setup.** Open `modules/sms/skills/saasaloy-sms/SKILL.md` at the "White Info BD (Bangladesh)" heading.

- [ ] Setup complete

### TC-3.1: The White Info BD runbook section reads correctly  ·  🟡 Normal

**Goal.** A developer with no context can set up the provider from the runbook alone.

**Steps**

1. Read the setup steps, the "Fixed egress IP" section and the provider notes.
   - [ ] The steps are in the order a developer does them, and nothing is missing
   - [ ] The relay advice in "Fixed egress IP" is safe and clear enough to follow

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
pnpm run verify:content && pnpm run verify:pins && pnpm run docs:check && pnpm run badges:check
```

```sh
pnpm docs:stale
```

```sh
node -e 'const d=require("./modules/sms-whiteinfobd/registry-item.json");console.log(JSON.stringify({dependsOn:d.dependsOn,needs:d.needs,files:d.files.map(f=>f.target),tables:d.entries.map(e=>e.table),req:Object.keys(d.envRequiredWhen),opt:d.envOptional,svc:d.envServices}))'
```

```sh
cd .dev/playground && ./saasaloy add sms -y && ./saasaloy add sms-whiteinfobd -y
```

```sh
cd .dev/playground && ./saasaloy add sms-whiteinfobd -y && git status --porcelain
```

```sh
cd .dev/playground && pnpm --filter @repo/sms typecheck && pnpm --filter @repo/api typecheck
```

- ✅ C1 · descriptor → `dependsOn ["sms"]`, `needs ["vendor-account"]`, targets `@sms/providers/whiteinfobd.ts` and `@sms/env/whiteinfobd.ts`, tables `sms.providers` and `sms.envPresets`, `envRequiredWhen` on `WHITEINFOBD_API_KEY`, `envOptional ["WHITEINFOBD_API_URL"]`, `envServices` api only, at `036e4da0`
- ✅ C2 · `files/env.test.ts` → 3 of 3 pass in `pnpm gate` at `036e4da0`: blank key passes on `console`, names `WHITEINFOBD_API_KEY (sms-whiteinfobd)` on `whiteinfobd`, defaults the URL to `https://sms.whiteinfobd.com`
- ✅ C3 · `scripts/env-presets.test.ts` → 219 of 219 pass, with 5 `sms-whiteinfobd` checks (preset ships, names exactly its envVars, requiredWhen matches, envServices, envOptional)
- ✅ C4–C11 · `files/whiteinfobd.test.ts` → 33 of 33 pass in `pnpm gate` at `036e4da0`, covering: `code 1000` → `messageId`; the table of 2001, 2002, 2003, 2004, 2005, 2006, 3000, 1002 and 9999 with code, `providerCode` and `retryable: false`; HTTP 200 with `2002` throws and HTTP 422 with `1000` succeeds; `+14155550123` in `to[]` gives `invalid_number` with 0 requests; missing sender and missing key with 0 requests; `Authorization: Bearer secret-key`, no `?` and no key in the URL or body, `numbers: "8801712345678"`; 302 refused, `TimeoutError` not retryable, a 500-character HTML body cut to 200 characters
- ✅ C12 · sms runbook → provider table row, `### White Info BD (Bangladesh)`, `#### Fixed egress IP`, the approval note, `providerCode "2002"` and `"2003"` troubleshooting lines, and the `remove sms` note each found once
- ✅ C13 · `SMS_PROVIDER` description → names `whiteinfobd` in `modules/sms/registry-item.json` and `modules/sms/files/src/env-preset.ts`
- ✅ C14 · listings → `sms-whiteinfobd` in `README.md`, `modules/README.md`, `CONTEXT.md`, `docs/wiki/reference.md`, `apps/web/src/lib/module-catalog.test.ts` and the landing content; the catalog test "gives the README's providers and drivers" passes, and its count is derived from `descriptors.length`
- ✅ C15 · `pnpm docs:check` exits 0; `pnpm docs:stale` prints "every hand-written page is current"
- ✅ C17 · playground → `providers.generated.ts` has `smsProviders = [whiteinfobd()]`, `env-preset.generated.ts` has `smsEnvPresets = [whiteinfobdEnv()]`, `.env.example` has `WHITEINFOBD_API_KEY` with `@required-when SMS_PROVIDER=whiteinfobd`; the second `add` prints "sms-whiteinfobd is already installed" and leaves `git status --porcelain` empty; `@repo/sms` and `@repo/api` typecheck exit 0
- ✅ C20 · `pnpm gate` at `036e4da0`: lint, typecheck, `turbo run test`, `test:modules`, `test:base` and `test:tooling` pass, then `verify:content`, `verify:pins`, `docs:check` and `badges:check` exit 0
- ❌ C20 · `pnpm run test:scripts` exits 1: 7 tests in `scripts/agent-bench/agent-bench.test.ts` fail with `ERR_PNPM_NO_OFFLINE_META: Failed to resolve fast-wrap-ansi in package mirror`. The branch does not touch `scripts/agent-bench` or any lockfile. The acceptance check verifies this claim against `main`.

## Not covered / needs human judgment
- C16, C18 and C19 need a White Info BD account, a real phone and a deployed Worker. Scenarios 1 and 2 hold them.
- Delivery reports, balance, sender listing and scheduled sends are non-goals of issue #426.
- Performance and concurrency: the provider sends one request after another, and no load test applies.

## Overall result
_Tick one when you finish the run, or skip the ticks. Report each failure in the agent session or as a PR comment, and the agent records it here._

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
