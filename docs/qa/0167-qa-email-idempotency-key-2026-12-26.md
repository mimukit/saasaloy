# QA Plan: Email idempotency key and sends from Workers

_Generated 2026-12-26 · against `15a287de` (clean) · covers issue #110 and the Workers send fix_

## Summary
- A caller can name an email send with `idempotencyKey`.
- A retry with the same key does not deliver twice under `resend`, `reloop` and `plunk`. The other providers ignore the key and say so.
- `plunk`, `resend`, `reloop` and `ses` send from a Worker. Before the fix, every send from a Worker failed and reported a retryable error.

## Environment
- Branch under test: `issue-110-idempotent-sends-across-providers`.
- The automated checks use stubs of the documented vendor contracts, in Node and in `workerd`. No check called a real vendor, because no vendor key was available to the run.
- The change has no UI, so there are no screenshots.

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: A project with a real Resend key | A repeated key delivers one email | 🟡 Normal |
| TC-2.1 | 2: A deployed api Worker | A password reset mail arrives | 🔴 Critical |

## Scenario 1: A project with a real Resend key

**Setup.** Run once. Use an address you can read, and a sender on your verified domain.

1. Set the three values.

```sh
export RESEND_API_KEY=re_your_key FROM=app@your-domain.com TO=you@example.com
```

2. Go to the root of the branch checkout.

- [ ] Setup complete

### TC-1.1: A repeated key delivers one email  ·  🟡 Normal

**Goal.** The real Resend API replays the first send that this provider made.

**Steps**

1. Send the same message two times with one key.

   ```sh
   node --import ./scripts/ts-resolve-hook.ts --input-type=module -e 'const { resend } = await import("./modules/email-resend/files/resend.ts"); const m = { to: [process.env.TO], from: process.env.FROM, subject: "Key test", html: "<p>Key test</p>", text: "Key test", idempotencyKey: "qa-0167-" + new Date().toISOString().slice(0, 16) }; for (const n of [1, 2]) console.log(n, await resend().send(process.env, m));'
   ```

   - [ ] Both lines show the same `messageId`
2. Open the inbox.
   - [ ] The inbox holds one copy of the message

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** No reset.

## Scenario 2: A deployed api Worker

**Setup.** Run once, in a project that uses `email-resend`, `email-plunk`, `email-reloop` or `email-ses`.

1. Take the update for the provider module.
2. Deploy the api Worker.

- [ ] Setup complete

### TC-2.1: A password reset mail arrives  ·  🔴 Critical

**Goal.** The provider sends from the real Workers platform to the real vendor.

**Steps**

1. Ask for a password reset for your own account.
   - [ ] The mail arrives

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** No reset.

## Automated verification (by AI agent)
_Checks the agent ran itself. No action needed from the tester._

```sh
node --import ./scripts/ts-resolve-hook.ts --test "modules/email*/files/**/*.test.ts"
```

- ✅ C1: the core passes a key unchanged, and a send with no key carries none.
- ✅ C2: an empty or whitespace-only key throws `invalid_message`, and the provider does not run.
- ✅ C3: `plunk`, `resend` and `reloop` send `Idempotency-Key` only when the caller gives a key.
- ✅ C4: a send that times out after acceptance and is retried with its key delivers once. Before the change, the same test counts two deliveries. Resend and Reloop return the first id. Plunk throws a 409 error that names the first status.
- ✅ C5: `cloudflare` and `ses` make the same request with and without a key, and `console` logs each send.
- ✅ C6: each documented 400, 409 and 422 idempotency answer maps to the code and `retryable` flag of ADR 0083.
- ✅ C7: the earlier assertions pass unedited. An independent review compared the old and new `plunk`, `resend` and `reloop` files with no key, over 13 statuses and 8 body shapes, and found equal results. An owner-written provider and an exhaustive `EmailErrorCode` switch compile under `--strict`.
- ✅ C8: ADR 0083 records the four questions of the issue and cites each vendor page.
- ✅ C9: the parts of `pnpm gate` pass at `15a287de`, run in parallel lanes. `pnpm scaffold:check` passes on the MVP modules plus every email provider (20 modules).

One run of the full `pnpm gate` stopped on a 5 second timeout in `packages/cli/src/commands/apply-run.test.ts`, at a load average of 35. That file passes alone. The full CLI suite passes with two workers and a 30 second test limit.

### Sends in workerd

The real provider files run through the email core in `workerd` 2026-12-17, at the shipped compatibility date 2026-07-21. All outbound traffic goes to a local HTTP server that records each host and credential. The run after the fix gives the same results at compatibility date 2026-12-17.

| Case | Before the fix, all four providers | After the fix |
|---|---|---|
| 200 | `TypeError: Invalid redirect value`, reported as retryable; no request leaves | ✅ one request, one delivery, the id returns |
| 302 and 307 to another host | the same `TypeError` | ✅ `refused redirect (HTTP <status>)`, not retryable; the other host sees no request |
| The vendor accepts, then drops the connection | the same `TypeError` | ✅ `request failed`, retryable |
| Keyed retry after that drop | the same `TypeError` | ✅ `resend` and `reloop` return the first id, `plunk` throws its 409, and each delivers once in total. `ses` delivers twice, because SES takes no key |

- ✅ Control: a plain `fetch` with `redirect: "follow"` and an `x-api-key` header sends that header to the other host, so the server detects a leak.
- ✅ Option search: `workerd` also refuses `cache` values other than `no-store` and `no-cache`, and a non-empty `integrity`. No shipped fetch passes either one. It accepts `credentials`, `mode`, `keepalive`, `referrer`, `referrerPolicy`, `priority` and `duplex`.
- ✅ `scripts/fetch-redirect.test.ts` named exactly the four provider files before the fix, and passes after it.

## Not covered / needs human judgment
- A real send through Plunk, Reloop or Resend. The provider tests stub `fetch` with the documented answers.

## Overall result

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
