# QA plan: email-resend provider (#406)

Branch `issue-406-add-the-resend-email-provider-module`. Plan `docs/plans/0129-plan-email-providers-resend-reloop-ses-2026-12-01.md`, Phase 1.

## What changed

- New provider module `modules/email-resend/`: `files/resend.ts` (one `fetch` to `POST https://api.resend.com/emails`), `files/env.ts` (the `RESEND_API_KEY` preset, required only while `EMAIL_PROVIDER=resend`), tests on `node:test`, and the test-only `provider.ts` shim.
- Docs: the `saasaloy-email` skill (frontmatter list, env table, provider table, setup runbook, removal and failure lines), the `EMAIL_PROVIDER` description in `modules/email/registry-item.json`, `README.md`, `modules/README.md`, the fallback graph line in `docs/wiki/architecture.md`, and `docs/wiki/generated/`.

## Agent results

All results are at `bb5c8df1`, with a clean tree.

- ✅ C1 · `saasaloy add email email-console email-resend --yes` in `.dev/qa-406` (CLI built from this branch, `SAASALOY_REGISTRY_DIR=$PWD/modules`) → exit 0. `packages/email/src/providers.generated.ts` holds `import { resend } from "./providers/resend"` and `[consoleEmail(), resend()]`. `packages/env/.env.example` holds `# @required-when EMAIL_PROVIDER=resend` on the line above `RESEND_API_KEY=`. `packages/email/src/env-preset.generated.ts` holds `[resendEnv()]`.
- ✅ C2 · after a commit in `.dev/qa-406`, a second `saasaloy add email-resend --yes` → exit 0, and `git status --porcelain` prints nothing.
- ✅ C3 · `modules/email-resend/files/resend.test.ts` pins the payload (`reply_to` absent when `replyTo` is unset, present when set, `text` kept, `to` as one array), the bearer header, `redirect: "error"`, the abort signal, and one test per row of the issue's error table (12 code rows plus 5 status-only rows, an unknown code, a 51-recipient 422, and a non-JSON 502).
- ✅ C4 · "throws before the request when RESEND_API_KEY is unset" asserts `EmailError("provider_error")` naming `RESEND_API_KEY` and zero `fetch` calls.
- ✅ C5 · `pnpm test:modules` → exit 0, 1755 pass, 0 fail. `pnpm test:scripts` → exit 0, 1063 pass, 0 fail. `pnpm lint` → exit 0. `pnpm docs:check` → exit 0.
- ✅ C6 · `grep -c "email-resend" README.md modules/README.md` → `README.md:1`, `modules/README.md:1`.

The agent removed `.dev/qa-406` after the run.

## Manual cases

No case needs a person for this issue. The real send through Resend, and the record of its unverified-sender response, belong to plan Phase 4, which runs attended after the three provider PRs merge.

1. Optional: in a `.dev` project with `email-resend`, set `EMAIL_PROVIDER=resend`, a real `RESEND_API_KEY` and an `EMAIL_FROM` on a verified Resend domain, run `pnpm env:setup`, and send the welcome template. Expect a Resend email id as `messageId` and the message in the inbox.
