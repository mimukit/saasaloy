# Plan: Sonner toasts and action feedback

Grilled: 2026-12-17

## Context

A Saasaloy project has two toast libraries today. The `shell` module ships `components/shell/toast.tsx`, a coss ui adaptation of `@base-ui/react/toast`, and 25 files in `admin`, `app`, `agent`, `api-keys-*`, `cms`, `ecommerce` admin, `feature-flags`, `multitenant`, `notification`, `payment`, `subscription` and `teams` call its `toastManager.add`. The base template's `packages/ui/src/components/sonner.tsx` ships Sonner 2.0.8 (plan 0102), but nothing mounts its `Toaster` and nothing calls `toast()`.

The owner wants Sonner as the one toast library. The reasons: the toast must not depend on the UI primitive library, so that Base UI can be replaced later without a change to any toast, and shadcn/ui uses Sonner for its toast too.

A read-only audit on 2026-12-17 found 13 action controls with no success or no failure feedback, plus 2 small gaps. Five of them are copy buttons that say nothing when the clipboard refuses the write. This plan fixes all of them.

Goal: every action in a Saasaloy project tells the user whether it worked, through one toast API that does not name its library.

Check: each control in the gap list shows a visible result on success and on failure; no file outside `packages/ui/src/components/sonner.tsx` and `packages/ui/src/lib/notify.ts` imports `sonner`; no file imports `components/shell/toast`; and the repo's done-gate passes.

## Design decisions (settled)

| Decision | Resolution |
|----------|-----------|
| Toast library | Sonner 2.0.8, already exact-pinned in the base `packages/ui/package.json`. The shell's Base UI toast is removed. Owner, 2026-12-17. |
| Where Sonner lives | It stays in the base template's `packages/ui`: `src/components/sonner.tsx` (the `Toaster`) and a new `src/lib/notify.ts`. No new workspace. Owner, 2026-12-17. |
| Separation from Base UI | Call sites import only `notify` from `@repo/ui/lib/notify`. Only `sonner.tsx` and `notify.ts` import `sonner`, and neither imports `@base-ui/react`. A later swap of either library changes those two files only. A script test enforces the import rule (Phase 2). |
| The `notify` API | `notify.success(title, options?)`, `notify.error(title, options?)`, `notify.info(title, options?)`, `notify.warning(title, options?)`, with `options` = `{ description?: string; duration?: number }`. It returns nothing. It covers every option the 25 call sites use today: `type`, `title`, `description`, and `timeout` once in `payment` (becomes `duration`). |
| Toast look | The existing `sonner.tsx` base: `popover` background, theme border and 0.75rem radius, theme read from the `.dark` class. Each lucide icon (16px) sits in a 28px rounded chip tinted with its status colour, at 8% on light and 16% on dark (`DESIGN.md:260`), set through Sonner's `icons` prop. Title 14px semibold, description 13px `muted-foreground`. Only error toasts show a close button. The bump and shake keyframes in `shell.css` go away. Owner, 2026-12-17. |
| Error countdown line | An error toast shows a 2px line in `destructive` along its bottom edge, inside the 12px corners. It shrinks from full to empty over the toast's `duration` as a CSS animation. It pauses while Sonner pauses its timer (pointer over the toaster, or the page hidden). Under `prefers-reduced-motion`, the line does not show. Success, info and warning toasts have no line. |
| Mockup approved | 2026-12-17, round 2, option D + C (icon chip from round 1 option D, countdown line from option C). Design read: surface product, audience admin operators, rung 1 (`modules/admin/files/DESIGN.md`), signature the red countdown line on the error toast, density compact. Gist: https://gist.github.com/mimukit/60e583e0d41a1156c2a59e4b5a6a4b2a, prefix `0141-r2-toasts-dc`. Light: https://gist.githubusercontent.com/mimukit/60e583e0d41a1156c2a59e4b5a6a4b2a/raw/0141-r2-toasts-dc-light-1600.png. Dark: https://gist.githubusercontent.com/mimukit/60e583e0d41a1156c2a59e4b5a6a4b2a/raw/0141-r2-toasts-dc-dark-1600.png. No issue comment: the plan issue did not exist at approval. |
| Stack behaviour | Sonner's default: the toasts collapse into a stack and expand on hover. The mockups show the expanded state. Grill Q15, defaulted. |
| Where the `Toaster` mounts | Once in `__root.tsx` of `admin` and of `app`, where `ToastProvider` sits today, above both the signed-in and the signed-out branch. Position `bottom-right`, as today, unless the mockup round changes it. |
| Storefront and Astro pages | They keep inline messages and mount no `Toaster`. Each shop component is its own Astro island, so one provider cannot cover a page. This covers `ecommerce/files/web`, `waitlist/files/web` and saasaloy.com (`apps/web`). |
| Copy failures | Every copy button reports a refused clipboard. This reverses the comments in `api-key-workspace.tsx:604` and `agent-keys.tsx:293`, which ignore the failure on purpose. Owner, 2026-12-17. The failure text tells the user to select the text and copy it by hand. |
| Copy helper | Copy buttons keep `copyText` from `@repo/ui/lib/clipboard` and call `notify` in the `.then`/`.catch` branches. No new copy helper. |
| Inline or toast | A toast for an action that closes its dialog or runs away from its result (sign-out from the palette, mark read, bulk confirm, upload, delete). An inline line for an action inside a form or beside the value it acts on (shop sign-out, resend code, page header refresh, the saasaloy.com copy buttons). |
| UI house rules | `modules/admin/files/DESIGN.md:286`: every save reports its result in a toast. `DESIGN.md:256`: toasts take the `popover` tone. `apps/web/DESIGN.md:317`: the copy button shows its state in place and never moves the layout, so the failed state must fit the width of "Copy" and "Copied". `DESIGN.md:299` (the toast bump and shake) changes in Phase 2. |
| Migration for existing projects | The shell toast goes away at once, with no shim and no codemod. `saasaloy update` deletes a file a module no longer ships (`modules/admin/update-notes/0012-shell-app-glue.md`), so it deletes `components/shell/toast.tsx`. The update note gives the `toastManager.add` to `notify.*` mapping, and the project typecheck finds each owner call. The CLI is at 0.14, so a break is acceptable. Grill Q1, asked, 2026-12-17. |
| Older projects and `sonner.tsx` | `packages/ui/src/components/**` is in `ownedFiles` of `_saasaloy-base.json`: the update writes `sonner.tsx` only when the path is new, and never changes it afterwards. `lib/notify.ts` is not owned, so updates keep it current. Keep library settings that must reach every project (durations, close button) in `notify.ts`, not in `sonner.tsx`. |
| Error toast duration | `notify.error` sets `duration: 8000` and `closeButton: true`. Success, info and warning keep Sonner's 4-second default with no close button. A caller's `duration` wins. Grill Q2, asked, 2026-12-17. |
| `notify.promise` | Left out until a caller needs it. Grill Q4, defaulted. |
| Stack limit | Sonner's default of 3 visible toasts. Bulk actions raise one toast each. Grill Q5, defaulted. |
| Import rule scope | The script test also fails on any import of `@base-ui/react/toast`. Grill Q6, defaulted. |
| Copy success in the API key screens | `notify.success("Key copied")` in both `api-keys-user` and `api-keys-organization`. The agent `CopyButton` keeps its check icon. Grill Q7, defaulted. |
| Admin palette sign-out | `modules/admin/files/src/components/commands.ts:30` gets the same failure toast as the app palette. Grill Q8, defaulted. |
| saasaloy.com copy failure | The button shows `TriangleAlertIcon` and "Failed" for 2 seconds with the existing timer, at the same width as "Copied", and keeps the text selected. The `sr-only` status says "Copy failed. Select the text and copy it by hand." Grill Q11, asked, 2026-12-17. |
| Inline wording | Resend: "We sent a new code to {phone}." Shop sign-out failure: "Could not sign out. Try again." Grill Q10, defaulted. |
| Tracking | The plan is committed to `main`. One GitHub issue covers every phase. Grill Q12, asked, 2026-12-17. |
| Test approach | The import rule is a vitest script test in `scripts/`, beside `scripts/ai-spec-imports.test.ts`, which reads sources through `scripts/source-imports.ts`. `notify.ts` gets a unit test beside it that mocks `sonner` and checks each method forwards `title`, `description` and `duration`. The gap fixes get no new component tests; each gets a manual check in the QA plan. |

## Approach

Swap the toast in one phase across the whole repo, behind `notify`, then fix the gaps through `notify`. This reuses Sonner and `sonner.tsx` from plan 0102, `copyText` from `packages/ui/src/lib/clipboard.ts`, the inline `ErrorLine` of the shop components, the `aria-live` copy line of `teams/organization-workspace.tsx`, and the copied-state timer the saasaloy.com copy buttons already have.

Rejected: keep the Base UI toast and add `notify` over it. It is a smaller change, but it ties the toast to Base UI, which is what the owner wants to remove.

### Phase 1: Approve the toast look (#452)

The grill on 2026-12-17 settled this phase: see the `Mockup approved` row. Nothing is left to build.

Done when: this plan has a Design decisions row that names the approved mockup round and its date.

### Phase 2: Sonner behind `notify`, the shell toast removed (#452) (built 2026-12-17)

- Add `packages/cli/templates/base/packages/ui/src/lib/notify.ts` and its unit test.
- Add the import-rule script test in `scripts/`: only `sonner.tsx` and `notify.ts` import `sonner`, and nothing imports `components/shell/toast`.
- Replace `ToastProvider` with `<Toaster />` in `modules/admin/files/src/routes/__root.tsx` and `modules/app/files/src/routes/__root.tsx`.
- Replace every `toastManager.add({ type, title, description, timeout })` with the matching `notify.<type>(title, { description, duration })` in the 25 files.
- Delete `modules/shell/files/ui/components/shell/toast.tsx`, its row in `modules/shell/registry-item.json`, and the four `--animate-toast-*` animations and keyframes in `modules/shell/files/ui/styles/shell.css`. Update `scripts/shell-tokens.test.ts` where it names `--toast-height`.
- Add `modules/shell/update-notes/0007-sonner-toasts.md`: the update deletes `components/shell/toast.tsx` and the toast motion. A table maps `toastManager.add({ type, title, description, timeout })` to `notify.<type>(title, { description, duration })`, and `ToastProvider` to `<Toaster />` from `@repo/ui/components/sonner`. The owner fixes each call the typecheck reports.
- Update the docs: `saasaloy-shell`, `saasaloy-app`, `saasaloy-admin` and `saasaloy-payment` skills, `modules/admin/files/DESIGN.md:286` and `:299`, and the base `packages/ui/AGENTS.md` (name `notify` as the one toast API). Run `pnpm docs:generate` and `pnpm docs:stale`.
- Put `duration: 8000` and `closeButton: true` in `notify.error`.
- Style the toasts to the approved mockup: the tinted icon chips through the `icons` prop and `classNames` in `notify.ts` or `sonner.tsx`, and the error countdown line as a CSS animation keyed to Sonner's `data-type="error"`, with its reduced-motion rule. The CSS goes in a new base file, `packages/ui/src/styles/toast.css`, that `_saasaloy-base.json` does not list in `ownedFiles`, so updates keep it current. `globals.css` is an owned file and never reaches an existing project. `modules/admin/files/ui/styles/admin.css` and `modules/app/files/ui/styles/app.css` import `toast.css` beside `shell.css`.
- In `.dev/playground`, add `admin` and `app`, then trigger one success and one error toast in each.

Done when: the toasts in the playground match the approved mockup in light and dark, with the countdown line on error toasts only; the profile save in `app` shows a Sonner success toast, and a failed members remove in `admin` shows a Sonner error toast, in the playground; `grep -rn "components/shell/toast" modules packages` prints nothing; the import-rule test passes; and the repo's done-gate passes.

### Phase 3: Failure feedback (#452) (built 2026-12-17)

- Shop sign-out: make `signOut()` in `ecommerce/files/web/lib/shop-auth.ts:201` return whether it worked. `Checkout.tsx:464` and `SignInGate.tsx:63` reload on success and show an inline `ErrorLine` on failure.
- Palette sign-out: `app/files/src/components/commands.ts:117`, `app-shell.tsx:144` and `admin/files/src/components/commands.ts:30` call `notify.error` when `signOut()` fails. The account menu keeps its inline error.
- Mark read: add `onError` with `notify.error` to `useOpenNotification` in `notification/files/app/lib/notifications.ts:133`.
- Bulk cash confirm: in `payment/files/admin/routes/payments.tsx:1183`, add `onError` with `notify.error` that names how many payments were confirmed before the error. Move `refresh()` and `refreshCount()` into `onSettled`.
- User API key copy: `api-keys-user/files/app/routes/api-keys.tsx:281` uses `copyText`, `notify.success` on success and `notify.error` on failure.
- Organization API key copy: `api-keys-organization/files/admin/components/api-key-workspace.tsx:604` gets `notify.success` and `notify.error`, and loses the comment that ignores the failure.
- Agent copy: `agent/files/ui/blocks/agent/agent-keys.tsx:293` keeps its check icon on success and calls `notify.error` on failure.
- Page header refresh: add `error?: string | null` to `PageHeaderUpdated` in `shell/files/ui/blocks/shell/page-header.tsx` and render it beside the button with `role="alert"`.

Done when: each control above shows its failure message when the action fails in the playground (block the API route or deny clipboard access), and the repo's done-gate passes.

### Phase 4: Success feedback and small gaps (#452) (built 2026-12-17)

- Resend code: `auth-phone/files/ui/blocks/auth/code-input.tsx:113` and `ecommerce/files/web/components/shop/PhoneStep.tsx:182` show an inline `role="status"` line: "We sent a new code to {phone}."
- Busy gate: `useRequestGate.run` in `auth-phone/files/app/lib/phone-auth.ts:145` returns `"busy"` when a request is in flight. `phone/sign-up.tsx` and `phone/reset.tsx` treat `"busy"` as "still waiting", not as success.
- Payment Confirm, Reject and Refund: `payments.tsx:1126` calls `notify.success` with the amount and the new status.
- Product images: `ecommerce/files/admin/components/shop/product-images.tsx:55` calls `notify.success("N images added")` after the loop when at least one image was added.
- File delete: `file-uploads/files/admin/routes/files.tsx:67` calls `notify.success("File deleted")`.
- Session revoke: `app/files/src/routes/security.tsx:227` calls `notify.success("Session signed out")`.

Done when: each control above shows its success message in the playground; a second resend tap during a request does not reset the countdown; and the repo's done-gate passes.

### Phase 5: saasaloy.com copy failures (#452) (built 2026-12-17)

`apps/web` ships with the docs site deploy at release, not with the template, so this phase stands alone.

- `apps/web/src/pages/index.astro:148`, `apps/web/src/layouts/DocsLayout.astro:296`, `apps/web/src/components/docs-command.tsx:56` and `apps/web/src/components/command-field.tsx:96` show `TriangleAlertIcon` and "Failed" for 2 seconds on a failed copy, with the existing timer, and keep the text selection.
- The `sr-only` status region announces "Copy failed. Select the text and copy it by hand."
- The words go in `apps/web/src/content/landing.ts`. Update `apps/web/DESIGN.md:317` and `:319` to name the failed state.

Done when: on a plain-HTTP origin, each copy button shows "Failed" at the same width as "Copied", the text stays selected, and the repo's done-gate passes.

## Open questions

None. The grill on 2026-12-17 settled every question.

## Non-goals

- A toast in the shop storefront, the waitlist web form or saasaloy.com. They keep inline messages.
- Feedback for dashboard quick actions. The `QuickAction.run` contract returns `void`, and each command owns its own feedback.
- A message when the theme choice is not saved to `localStorage` (`shell/files/ui/blocks/shell/theme-toggle.tsx:90`).
- A route that passes `updated` to `PageHeader`. No route does today; Phase 3 changes only the block contract.
- Success or failure pages. Checkout already redirects to its order page, and no other flow needs a result page.
- Replacing Base UI in the other primitives.
- A confirm dialog before a file delete in `file-uploads`. It is a safety gap, not a feedback gap, and it needs its own issue later (grill Q3).
