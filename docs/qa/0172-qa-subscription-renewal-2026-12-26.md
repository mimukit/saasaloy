# QA Plan: Renew a subscription through a payment

_Generated 2026-12-26 · against the merge of `da1c8a6c` from `main` into the branch · covers issue #216_

## Summary

- A plan with a `price` and `renewal: "payment"` renews when the subscriber pays for the next period through the `payment` capability.
- It works when a confirmed payment adds exactly one period, and nothing else does.

## Environment

- Branch under test: `issue-216-renew-a-subscription-through-the-payment`
- Worktree: `~/worktrees/saasaloy/issue-216-renew-a-subscription-through-the-payment`. Docker runs.
- The setup below uses a Postgres container of its own on port 55216 and dev servers on 12161 and 12165. It does not touch a Postgres on 5432, which `pnpm play:up` would need.
- Sign in to the admin app at `http://localhost:12161` as `superadmin@example.test` with the password `saasaloy-dev-password`. This account is both the subscriber and the staff member.
- Screenshots: local to this run and not committed, in `~/qakit/0172-qa-subscription-renewal-2026-12-26/`.

Run this from the worktree. It takes about four minutes, and it leaves the servers running until you press Ctrl-C:

```sh
docker run -d --name saasaloy-216-qa -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55216:5432 postgres:17
until docker exec saasaloy-216-qa pg_isready -q -h 127.0.0.1; do sleep 1; done
SCAFFOLD_DATABASE_SERVER=postgres://postgres:postgres@127.0.0.1:55216/postgres pnpm scaffold:check --keep --modules=subscription-console,payment-manual,payment-console,queue-memory,email-console,logger-console
cd .dev/scaffold-check/full
python3 - <<'PY'
p = "packages/subscription/src/plans.ts"
s = open(p).read()
i = s.rindex("]);")
s = s[:i] + """  { id: "taka", name: "Taka", price: { monthly: { amount: 49900, currency: "BDT" } }, renewal: "payment" },
  { id: "taka-max", name: "Taka Max", price: { monthly: { amount: 99900, currency: "BDT" } }, renewal: "payment" },
]);
"""
open(p, "w").write(s)
p = "packages/payment/src/index.ts"
s = open(p).read()
s = 'import { manual } from "./providers/manual";\n' + s.replace(
    "providers: [...paymentProviders]",
    'providers: [manual({ methods: { bkash: { account: "01712345678", kind: "personal", name: "Rahim Traders" } } }), ...paymentProviders]',
)
open(p, "w").write(s)
PY
sed -i 's/^PAYMENT_PROVIDER=.*/PAYMENT_PROVIDER=manual,console/' packages/env/.env
echo 'SUBSCRIPTION_APP_URL=http://localhost:12161/subscription' >> packages/env/.env
pnpm env:setup && DEV_PORTS_BLOCK=216 pnpm dev:ports && pnpm db:seed
pnpm dev
```

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|---|---|---|---|
| TC-1.1 | 1: a subscription three days from its end | Pay, confirm, and read each step as a subscriber | 🔴 Critical |
| TC-1.2 | 1: a subscription three days from its end | Reject a payment | 🔴 Critical |
| TC-1.3 | 1: a subscription three days from its end | Move to a dearer plan | 🔴 Critical |

## Scenario 1: a subscription three days from its end

**Setup.** Run once, for every case in this scenario.

1. Open `http://localhost:12161/subscription` and press the button beside **Taka**.
2. In a second terminal, in the worktree, move the period end to three days from now:

```sh
DB=$(grep '^DATABASE_URL=' .dev/scaffold-check/full/apps/api/.env | sed 's|.*/||')
docker exec saasaloy-216-qa psql -U postgres "$DB" -c "update subscriptions set period_end = now() + interval '3 days' where plan like 'taka%'"
```

- [ ] Setup complete

### TC-1.1: Pay, confirm, and read each step as a subscriber  ·  🔴 Critical

**Goal.** A subscriber understands what to do at each step, and staff can tell what they confirm.

**Steps**

1. Refresh the page. Press **Renew**.
   - [ ] The Renewal card says clearly what to pay, where, and what to type back
     - screenshots: `2-renew-light-1440` · `3-pay-light-1440` · `3-pay-dark-1440` · `3-pay-light-375`
2. Type `8N7A6D5E4F`, `01911111111` and `499`. Press **Send for review**.
   - [ ] The review message is one you would send to a customer
     - screenshot: `4-review-light-1440`
3. Open **Payments**, select the payment, and press **Confirm payment**.
   - [ ] The reference `subscription · <id>` with the user's email is enough for staff
     - screenshot: `5-staff-light-1440`
4. Open **Subscription** again.
   - [ ] The paid date is one month later than before

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what happened on a fail; why it was skipped_

### TC-1.2: Reject a payment  ·  🔴 Critical

**Goal.** A rejected subscriber knows what went wrong and can try again.

**Steps**

1. Run the setup command again, renew, submit any id, and press **Reject** on the Payments page.
2. Open **Subscription** again.
   - [ ] The warning reads well, and the date did not move
     - screenshots: `6-rejected-light-1440` · `7-locked-light-1440` · `7-locked-light-375`

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what happened on a fail; why it was skipped_

### TC-1.3: Move to a dearer plan  ·  🔴 Critical

**Goal.** You accept the rule that a dearer plan shortens the time already paid for.

**Steps**

1. Press **Change to this plan** beside **Taka Max**, then try to go back to **Taka**.
   - [ ] The paid date moves closer by about half, and the sentence above the plans explains it
   - [ ] The refusal to go back early, with its date, is clear
   - [ ] You accept this rule for your products

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what happened on a fail; why it was skipped_

**Reset.** Run after every case above.

Press Ctrl-C in the first terminal, then run from the worktree:

```sh
rm -rf .dev/scaffold-check && docker rm -fv saasaloy-216-qa
```

## Automated verification (by AI agent)

_Checks the agent ran itself. No action needed from the tester; listed here for context and sign-off._

The 62 HTTP checks behind C1 to C8 ran again on the merged code, and all pass. They ran against a project that the CLI scaffolded from this branch, with `subscription-console`, `payment-manual`, `payment-console` and `queue-memory`, on a Postgres 17 container of its own.

- ✅ C1 · the Renew action → absent 20 days before the end, present 3 days before
- ✅ C2 · a confirmed manual payment → `period_end` grows by exactly one month
- ✅ C3 · a rejected payment → the period does not move; the job then sets `past_due`, and the lockout job locks the row
- ✅ C4 · repeats → three confirms at once give one 200 and two 409; the job run three times at once writes one event; a hosted checkout paid three times at once extends once
- ✅ C5 · eight concurrent renews, five rounds → one payment each round
- ✅ C6 · late, cancel, plan and price → a payment after the lockout unlocks and gives the locked days back; a payment after a cancel keeps the period and the cancel; a payment after the end is `refused`; a new quote carries the new price
- ✅ C7 · another user's renewal → 404; no session → 401; a foreign `returnUrl` → 400
- ✅ C8 · a row written by Stripe on a payment-renewed plan → no view, no renewal, and the job leaves it unchanged
- ✅ Plan changes → a dearer plan cuts the paid time by the price ratio; a cheaper one is refused until renewal opens; a move to a vendor plan answers 400 and gives no free period; with a payment under review, both checkout and change-plan answer 409
- ✅ A submission that crosses a method switch, ten rounds → never two open payments
- ✅ A staff confirm whose transaction rolls back → extends nothing, and the retry extends once
- ✅ A payment whose listener never ran → the job applies it once
- ✅ Two attempts that were both really paid → two periods, so no money is lost
- ✅ `pnpm gate`, run part by part → lint, typecheck, content, pins, docs and badges exit 0, and so do the module, base, tooling and script tests. Three CLI tests in `apply-run.test.ts` ran past their 5 s limit while the machine was at load 27; the file passes with a 60 s limit, and this branch changes no CLI code
- ✅ The setup block above and the steps of TC-1.1 to TC-1.3 → run as written after the merge, and each step gives the result it names
- ✅ Unit tests, shipped as `renewal.test.ts` → 71 pass, and each of six rules broken on purpose fails at least one
- ✅ `pnpm verify:e2e`, all modules → both subscription journeys pass: `subscription-checkout.spec.ts` and the new `subscription-renewal.spec.ts`, which pays by bKash, confirms as staff, and runs axe on three states
- ❌ The same run, `detail-panel.spec.ts` "reduced motion fades the panel" → fails here each time. The branch changes nothing in `shell`, `admin` or the e2e library, and the spec passes in CI for #495
- ✅ `renewsByPayment` → `true` for `subscription-console` and `false` for `subscription-stripe`, each pinned in a test that ships with the provider
- ✅ A blank `SUBSCRIPTION_APP_URL` → `/subscription/renew` answers 200
- ✅ Route tests of `/subscription/renew` and `/subscription/renew/submit` → 200, 400, 401, 404 and 409
- ✅ `pnpm scaffold:check` with the modules above → typecheck, lint, 1376 tests and build pass
- ✅ `pnpm scaffold:check` with `subscription-console` and no `payment` → the same

### Browser checks

_Driven with Playwright and headless Chromium against the scaffolded admin app. Screenshots are local to this run and not committed._

- ✅ `/subscription` · with no subscription → no Renewal card
- ✅ `/subscription` · after a reload in the middle of a payment → the same step shows
- ✅ `/subscription` · a malformed transaction id → an error toast, and the typed values stay
- ✅ `/subscription` · after leaving a hosted checkout → "Continue to payment" leads back
- ✅ `/subscription` · the renew, pay and rejected steps → no WCAG A or AA violation in axe
- ✅ `/subscription` · at 1440 and 375 px → no horizontal overflow

## Not covered / needs human judgment

- A real gateway. SSLCOMMERZ and bKash need sandbox credentials, so only `payment-console` ran the hosted path.
- PR #479 is not merged. A unit test runs the listener inside `create`, as that PR does.
- The renewal-due email in a real inbox. Its content is tested.
- The first period of a payment-renewed plan is not charged, by design of this issue.

## Overall result

_Tick one when you finish the run, or skip the ticks._

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
