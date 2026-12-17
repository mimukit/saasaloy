# QA Plan: Sonner toasts and action feedback

_Generated 2026-12-17, updated 2026-12-17 · against `1ee65c624305475642427f4d419ea87491663578` (clean apart from this plan) · covers issue #452 and plan 0141: the Sonner `Toaster` behind `notify`, the removal of the shell toast, the failure and success feedback of each action, and the saasaloy.com copy failures_

## Summary
- Every action in a project reports its result through one toast API, `notify`, that Sonner implements.
- Working means each control in issue #452 shows its success or failure message, and the toasts match the approved round 2 mockup.

## Environment
True for the whole plan. Do this once, before Scenario 1.

- Branch / build under test: `issue-452-move-every-toast-to-sonner-and-report-every-action` at `1ee65c62`. The fix commit `1ee65c62` changes only `modules/app/files/src/components/use-sign-out.ts` and `modules/admin/files/src/components/sign-out-button.tsx`.
- Target: `.dev/playground`, the disposable playground that CONTRIBUTING.md "Manual QA" declares. The `full` preset installs `admin`, `app`, `api-keys-organization` and a database.
- Base URLs: admin `http://localhost:3001`, app `http://localhost:3002`, api `http://localhost:4000`.
- Credentials: `superadmin@example.test` and `member@example.test`, password `saasaloy-dev-password` (seeded by `pnpm play:up`).
- Port 5432 must be free. `pnpm play:up` starts its own Postgres container there and refuses a held port.
- Mockup: round 2, option D + C. Light: https://gist.githubusercontent.com/mimukit/60e583e0d41a1156c2a59e4b5a6a4b2a/raw/0141-r2-toasts-dc-light-1600.png. Dark: https://gist.githubusercontent.com/mimukit/60e583e0d41a1156c2a59e4b5a6a4b2a/raw/0141-r2-toasts-dc-dark-1600.png.
- Screenshots: local to this run at `7e4425f6` and not committed. They stay valid at `1ee65c62`, because the fix changes no toast code and no captured flow. The names under each case match the labels in the gallery. The agent captured them against faked api answers, so the data in them is sample data.

Launch with:

```sh
pnpm play:up --preset full
```

- [ ] Environment ready

## Test cases at a glance

Priority legend: 🔴 Critical · 🟡 Normal · 🟢 Low

| # | Scenario | Test case | Priority |
|------|----------|-----------|----------|
| TC-1.1 | 1: Full playground, signed in | Toasts match the approved mockup | 🔴 Critical |
| TC-1.2 | 1: Full playground, signed in | Organization API key copy reports its result | 🟡 Normal |

## Scenario 1: Full playground, signed in

**Setup.** Run once, for every case in this scenario.

1. Open the app at `http://localhost:3002/sign-in` in a desktop browser at 1440 px or wider.
2. Sign in as `member@example.test` with the password `saasaloy-dev-password`.
3. Open the admin app at `http://localhost:3001` in a second tab.
4. Sign in there as `superadmin@example.test` with the same password.

- [ ] Setup complete

### TC-1.1: Toasts match the approved mockup  ·  🔴 Critical

**Goal.** The success and error toasts in admin and app look like round 2, option D + C, in light and in dark.

**Steps**

1. In the app, open Settings, then Profile. Change the name and click "Save changes".
   - [ ] The "Profile saved" toast matches the mockup's success toast
     - the 28 px icon chip with its green tint, the 14 px title, no close button, no line at the bottom
     - the popover background, border and corner radius agree with the rest of the app
     - screenshots: `app-toast-success-light-1440` · `admin-toast-success-light-1440`
2. In the admin tab, open DevTools, then Network request blocking. Add the pattern `*/admin/members/*`.
3. Open Settings, then Members. Select another member, click "Remove member" and confirm.
   - [ ] The "The member was not removed" toast matches the mockup's error toast
     - the red icon chip, the title and the muted description, the close button in the top-right corner
     - the 2 px red line along the bottom edge, inside the rounded corners
     - screenshots: `admin-toast-error-light-1440` · `app-toast-error-light-1440`
   - [ ] The red line empties smoothly over about 8 seconds and stops while the pointer rests on the toast
4. Remove the blocking pattern. Switch both apps to dark with the theme control, then repeat steps 1 to 3.
   - [ ] The same look is correct in dark, with the chip tint stronger than in light
     - screenshots: `app-toast-success-dark-1440` · `app-toast-error-dark-1440` · `admin-toast-success-dark-1440` · `admin-toast-error-dark-1440`

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

### TC-1.2: Organization API key copy reports its result  ·  🟡 Normal

**Goal.** The organization API key banner tells the user when the copy worked and when the clipboard refused it.

**Steps**

1. In the admin tab, open `http://localhost:3001/api-keys`. Create a key with any name.
2. Click "Copy" in the banner.
   - [ ] A "Key copied" success toast shows, and the key pastes correctly in another field
3. In the DevTools console, run this snippet to refuse the clipboard, then click "Copy" again.

   ```js
   navigator.clipboard.writeText = () => Promise.reject(new Error("denied")); document.execCommand = () => false;
   ```

   - [ ] A "Copy failed" error toast shows with "Select the text and copy it by hand."

**Result**

- [ ] Pass
- [ ] Fail
- [ ] Skipped

**Notes.** _what actually happened on a fail; why it was skipped_

**Reset.** Run after every case above.

```sh
pnpm play:down
```

## Automated verification (by AI agent)
_Checks the agent ran itself. No action needed from the tester; listed here for context and sign-off._

Commands run (one per block; chain with `&&` when they must run together):

```sh
pnpm gate
```

```sh
grep -rn "components/shell/toast" modules packages
```

```sh
grep -rn "toastManager\|ToastProvider" modules packages apps docs/wiki --exclude-dir=node_modules
```

```sh
grep -n "Toaster" modules/admin/files/src/routes/__root.tsx modules/app/files/src/routes/__root.tsx
```

```sh
ls modules/shell/files/ui/components/shell/toast.tsx
```

```sh
grep -n "toast" modules/shell/files/ui/styles/shell.css modules/shell/registry-item.json
```

```sh
grep -c "notify" modules/shell/skills/saasaloy-shell/SKILL.md modules/app/skills/saasaloy-app/SKILL.md modules/admin/skills/saasaloy-admin/SKILL.md modules/payment/skills/saasaloy-payment/SKILL.md modules/admin/files/DESIGN.md packages/cli/templates/base/packages/ui/AGENTS.md
```

```sh
pnpm --filter @saasaloy/web build
```

- ✅ C24 · `pnpm gate` at `1ee65c62` (clean) → exit 0, reused from `/tmp/afk452-gate2.log` (written 1 minute after the commit); not run again. The earlier run at `7e4425f6` (`/tmp/afk452-gate.log`) also passed.
- ✅ C1 · `notify.test.ts` in the `ui` project of `test:tooling`, from the gate run at `1ee65c62` (reused) → 20 test files passed, 0 failed.
- ✅ C2 · `scripts/toast-imports.test.ts` from the gate run at `1ee65c62` (reused) → 6 tests passed, including "holds no sonner import outside the owners, and no Base UI or shell toast import".
- ✅ C2 · `grep -rn "components/shell/toast" modules packages` at `7e4425f6`, carried over to `1ee65c62` (its files are unchanged) → no output, exit 1.
- ✅ C3 · `Toaster` at `7e4425f6`, carried over to `1ee65c62` (its files are unchanged) → imported from `@repo/ui/components/sonner` and mounted once as `<Toaster position="bottom-right" />` in each `__root.tsx` (admin line 116, app line 67).
- ✅ C3 · `toastManager` and `ToastProvider` at `7e4425f6`, carried over to `1ee65c62` (its files are unchanged) → no match in `modules`, `packages`, `apps` or `docs/wiki`, except the migration table in `modules/shell/update-notes/0007-sonner-toasts.md`.
- ✅ C4 · shell at `7e4425f6`, carried over to `1ee65c62` (its files are unchanged) → `toast.tsx` does not exist; `shell.css` and `registry-item.json` hold no `toast` text; update note 0007 holds the table that maps `toastManager.add` and `ToastProvider` to `notify.*` and `<Toaster />` (6 rows).
- ✅ C7 · docs at `7e4425f6`, carried over to `1ee65c62` (its files are unchanged) → `notify` appears in the shell (2), app (5), admin (3) and payment (2) skills, admin `DESIGN.md` (1) and base `packages/ui/AGENTS.md` (2); `docs:check: 71 generated files are current.` in the gate log at `1ee65c62`.
- ✅ C14 · `modules/shell/files/ui/blocks/shell/page-header.tsx` at `7e4425f6`, carried over to `1ee65c62` (its files are unchanged) → `PageHeaderUpdated` has `error?: string | null`, and `Updated` renders it in `<span role="alert">` after the refresh button; the shell skill documents `query.isRefetchError ? query.error.message : null`. No route passes `updated` (plan non-goal), so no page renders it.
- ✅ C23 · `apps/web/DESIGN.md` at `7e4425f6`, carried over to `1ee65c62` (its files are unchanged) → lines 317, 319 and 321 name the failed state: triangle-alert icon, "Failed" at the same width for two seconds, the command selected, the polite announcement.
- ✅ `pnpm --filter @saasaloy/web build` at `7e4425f6`, carried over to `1ee65c62` (its files are unchanged) → exit 0 (`/tmp/afk452-qa-webbuild.log`), the `dist/client` that the docs browser checks below read.

### Browser checks
_Driven with headless Chromium (playwright-core 1.63, scripts in `/tmp/afk452-qa/`) against the playground dev servers (admin `http://localhost:3001`, app `http://localhost:3002`, shop `http://localhost:3000`) and saasaloy.com (`astro dev` on `http://localhost:3000`, built docs on `http://127.0.0.1:4391`) at `7e4425f6`; the sign-out checks ran again at `1ee65c62`, and every other result is carried over from `7e4425f6` because `1ee65c62` changes only the two sign-out files. No database runs: port 5432 is held by another project's container, so each script answers the api calls on `http://localhost:4000` with route mocks, and a failure is a mocked 500 or an aborted request. 8 screenshots, local to this run and not committed._

- ✅ C3 · admin `/members` and app `/profile` · Sonner region `section[aria-label^="Notifications"]` count → 1 in each, in light, dark and reduced motion; `[data-sonner-toaster]` count after a toast → 1.
- ✅ C6 · app `/profile` · "Save changes" with `update-user` answering 200 → `[data-sonner-toast][data-type="success"]` with title "Profile saved".
- ✅ app `/profile` · `update-user` answering 500 → error toast "Your profile was not saved", description "The api could not reach the database.".
- ✅ C6 · admin `/members` · remove Bob with `DELETE /admin/members/u_bob` answering 500 → error toast "The member was not removed", description "The api could not remove the member. Try again.".
- ✅ C6 · admin `/members` · the same remove with the request aborted → error toast "The member was not removed", description "Failed to fetch".
- ✅ admin `/members` · remove Bob answering 200 → success toast "Bob Example removed".
- ✅ error toast style (app and admin, light and dark) · close button → present; `animation-name` → `toast-countdown`, `animation-duration` → `8s`; `background-image` → `linear-gradient(...)` in the destructive colour.
- ✅ success toast style (app and admin, light and dark) · close button → absent; `animation-name` → `none`; `background-image` → `none`.
- ✅ reduced motion (`prefers-reduced-motion: reduce`) · error toast in app and admin → `animation-name` `none`, `background-image` `none`, close button still present.
- ✅ icon chip · 28 × 28 px, tint alpha 0.08 in light and 0.16 in dark; title `font-size` 14 px; `data-sonner-theme` follows the `.dark` class (`light` / `dark`).
- ✅ countdown pause · admin error toast → `animation-play-state` `running` at rest, `paused` on hover (`data-expanded="true"`), `running` after the pointer leaves, `paused` with `data-toast-paused` on the root while `document.hidden` is true, `running` when shown; the close button removes the toast (0 left).
- ✅ C9 · app `/` at `1ee65c62` (re-run) · palette "Sign out" with the sign-out request aborted → error toast "Could not sign out", description "The sign-out did not go through, so you are still signed in. Try again."; 1 sign-out request; URL stays `/`.
- ✅ C9 · app `/` at `1ee65c62` (re-run) · palette "Sign out" with the sign-out call answering HTTP 500 → the same error toast and description; URL stays `/`.
- ✅ C9 · admin `/` at `1ee65c62` (re-run) · palette "Sign out", request aborted and then HTTP 500 → the same error toast and description each time; URL stays `/`.
- ✅ account menu at `1ee65c62` (re-run) · app and admin sidebar menu "Sign out", request aborted and then HTTP 500 → `role="alert"` in the open menu: "The sign-out did not go through, so you are still signed in. Try again."; URL stays `/`.
- ✅ sign-out success at `1ee65c62` (re-run) · palette "Sign out" answering 200 → app goes to `/sign-in`, admin to `/login`, 0 error toasts.
- ✅ C10 · app `/notifications` · open an unread row with `POST /notifications/n1/read` answering 500 → error toast "Could not mark the notification read", description "The api answered 500."; the navigation still happens.
- ✅ C11 · admin `/payments`, Pending · select 3 cash payments, "Confirm cash received", second review request aborted → error toast "The bulk confirm stopped", description "1 of 3 cash payments were confirmed before the error. The list shows their current status."; 2 review calls; the list reloads once; the selection bar closes.
- ✅ C12 · app `/api-keys` · new key, "Copy" → success toast "Key copied", clipboard holds `sk_qa_0123456789abcdef`.
- ✅ C12 · app `/api-keys` · "Copy" with `writeText` rejected and `execCommand("copy")` false → error toast "Copy failed", description "Select the text and copy it by hand.".
- ✅ C13 · app `/agents` · "Copy the MCP address" → button label "Copied" with the `lucide-check` icon, 0 toasts.
- ✅ C13 · app `/agents` · the same button with the clipboard refused → error toast "Copy failed", description "Select the text and copy it by hand."; label stays "Copy the MCP address".
- ✅ C15 · app `/phone/sign-up` · "Send a new code" after the 60 s clock → `role="status"` "We sent a new code to +8801712345678."; the clock restarts at "You can ask for a new code in 60 s."; 2 send requests.
- ✅ C16 · app `/phone/sign-up` · "Send a new code" while the code check (delayed 3 s) is in flight → send requests stay at 2; the "Send a new code" button stays; no countdown and no status line; the check then shows "That code is not right. Check the SMS and try again.".
- ✅ C15 · shop `/shop/orders`, signed out · "Resend code" after the clock → `role="status"` "We sent a new code to +880 1712-345678."; the clock restarts at "Resend code in 1:01"; 2 send requests.
- ✅ C17 · admin `/payments` · "Confirm payment" → success toast "Payment confirmed", "The payment of BDT 4,500.00 is now Successful.".
- ✅ C17 · admin `/payments` · "Reject…", reason "Transaction not found" → success toast "Payment rejected", "The payment of BDT 4,500.00 is now Failed.".
- ✅ C17 · admin `/payments`, Successful · "Record refund…" of 500 → success toast "Refund recorded", "BDT 500.00 went back. The payment of BDT 4,500.00 is still Successful.".
- ✅ C18 · admin `/shop/products/prod1` · drop 2 PNG files → success toast "2 images added".
- ✅ C19 · admin `/files` · "Delete" → success toast "File deleted".
- ✅ C20 · app `/security` · "Sign out" on the other session → success toast "Session signed out".
- ✅ C8 · shop `/shop/checkout` · Contact "Change", "Sign out" with the request aborted → inline "Could not sign out. Try again."; no reload (window marker kept, no navigation); "Keep this number" clears the line.
- ✅ C8 · shop `/shop/checkout` · the same with sign-out answering 500 → the same inline line, no reload.
- ✅ C8 · shop `/shop/orders` (sign-in gate) · "Sign out" with the request aborted, and again with a 500 answer → inline "Could not sign out. Try again.", no reload.
- ✅ C21 · saasaloy.com `/` (`astro dev`) · clipboard missing → hero field "Copy" → "Failed" with the triangle icon, 88/88 px, the prompt selected; stage compact "CLI" → "Failed", 80/80 px, `add waitlist` selected; catalog compact "Prompt" → "Failed", 80/80 px, `npx saasaloy add api` selected; each back to its label after 2 s.
- ✅ C21 · saasaloy.com `/docs/getting-started/` (built `dist/client`) · docs code block → "Failed", 87/87 px, `npm install -g saasaloy` selected; docs command island → "Failed", 88/88 px, the prompt selected; each back to "Copy" after 2 s.
- ✅ C21 · the same five buttons with a resolving clipboard → "Copied" at the same widths (88, 80, 80, 87, 88 px), so "Failed" and "Copied" match.
- ✅ C22 · each of the five failed copies · the status region → "Copy failed. Select the text and copy it by hand.", empty again after 2 s.

## Not covered / needs human judgment
- The agent checks ran against faked api answers, because no database could start on this machine. TC-1.1 runs the profile save and the member remove against the real api.
- The organization API key copy (C12) needs `api-keys-organization`, which excludes `api-keys-user` and `agent`. TC-1.2 covers it on the `full` preset.
- The resend line on `/phone/reset` uses the same block and gate as `/phone/sign-up`, and was not driven.
- The plain `CommandField` variant (no prompt tabs) is on no saasaloy.com page, so no browser check reached it.
- Screen readers, mobile widths and browsers other than Chromium were not tested.

## Overall result
_Tick one when you finish the run, or skip the ticks. Report each failure in the agent session or as a PR comment, and the agent records it here._

- [ ] Pass: every case passed
- [ ] Fail: at least one case failed
- [ ] Partial: cases were skipped or not reached
