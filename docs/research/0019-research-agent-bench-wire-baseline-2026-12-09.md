# Agent benchmark: wiring baseline

The first full `--wire` baseline of the staged benchmark (plan 0134, Phase 6), run on 2026-12-09 from 02:00 Dhaka time at `d5c8b620`, after PR #434. The 41 wiring cases ran in two parts, one after the other, because one background command on this box stops after 2 hours.

- Part 1: 21 tasks, 20 PASS, 1 FAIL, 91 min, $29.06.
- Part 2: 20 tasks, 16 PASS, 3 FAIL, 1 without a result, about 120 min, $39.74 for the 19 finished tasks.
- Total: 41 tasks, 36 PASS, 4 FAIL, 1 without a result, about 211 min, $68.80.

`Tree: dirty` means an uncommitted edit to `docs/plans/0134-plan-agent-bench-module-coverage-2026-12-07.md`, which no benchmark script reads.

## Part 1

Stage: wire
Revision: d5c8b6209304e3f01622b1f9527ef2954aac55d8
Tree: dirty
Run: wire-2026-12-08t20-00-14-911z
Agent: /home/dev/.local/share/mise/installs/node/24.23.0/bin/node /home/dev/projects/saasaloy/scripts/agent-bench/agents/claude.ts --model claude-opus-5-5 --effort medium
Base: 39146f3e96e85a15
Wiring selection: ai-local ai-openrouter keyboard-palette in-product-alerts phone-sign-in blog-editor online-shop early-access-list inbox-cloudflare inbox-plunk inbox-reloop inbox-resend inbox-ses inbox-templates kv-local kv-workers-namespace kv-upstash-redis too-many-tries gradual-rollout pull-request-checks deploy-on-push
Time: 91 min
Tasks: 21 run, 20 PASS, 1 FAIL, 0 module(s) waiting
Cost: $29.06, the sum of what each agent call reported

| Module | Case | Why | Result | Detail | Minutes | Turns | Cost |
|--------|------|-----|--------|--------|---------|-------|------|
| ai, ai-mock, ai-sdk | ai-local | named | PASS | static checks, pnpm check and probe "model ok" | 9.8 | 34 | $1.47 |
| ai, ai-gateway | ai-openrouter | named | PASS | static checks and pnpm check (no probe) | 7.9 | 35 | $1.61 |
| command | keyboard-palette | named | PASS | static checks and pnpm check (no probe) | 5.4 | 19 | $0.88 |
| notification | in-product-alerts | named | PASS | static checks and pnpm check (no probe) | 11.5 | 48 | $2.48 |
| auth-phone, sms, sms-console, ratelimit, kv, kv-memory | phone-sign-in | named | PASS | static checks and pnpm check (no probe) | 7.4 | 26 | $1.27 |
| cms, file-uploads, storage, storage-memory | blog-editor | named | PASS | static checks and pnpm check (no probe) | 7.2 | 28 | $1.12 |
| ecommerce, auth-phone, sms, sms-console, ratelimit, kv, kv-memory, file-uploads, storage, storage-memory, payment, payment-console, cms | online-shop | named | PASS | static checks and pnpm check (no probe) | 16.5 | 76 | $3.06 |
| waitlist | early-access-list | named | PASS | static checks and pnpm check (no probe) | 7 | 21 | $0.84 |
| email, email-cloudflare | inbox-cloudflare | named | PASS | static checks and pnpm check (no probe) | 8 | 36 | $1.51 |
| email, email-plunk | inbox-plunk | named | PASS | static checks and pnpm check (no probe) | 8.4 | 37 | $1.71 |
| email, email-reloop | inbox-reloop | named | PASS | static checks and pnpm check (no probe) | 6.1 | 25 | $1.10 |
| email, email-resend | inbox-resend | named | PASS | static checks and pnpm check (no probe) | 8.6 | 42 | $1.64 |
| email, email-ses | inbox-ses | named | PASS | static checks and pnpm check (no probe) | 8.4 | 30 | $1.40 |
| email, email-console, email-react | inbox-templates | named | PASS | static checks and pnpm check (no probe) | 7.4 | 26 | $0.95 |
| kv, kv-memory | kv-local | named | PASS | static checks, pnpm check and probe "cache ok" | 7.6 | 15 | $0.72 |
| kv, kv-cloudflare | kv-workers-namespace | named | PASS | static checks and pnpm check (no probe) | 7 | 17 | $0.78 |
| kv, kv-upstash | kv-upstash-redis | named | PASS | static checks and pnpm check (no probe) | 6.1 | 25 | $1.11 |
| ratelimit, kv, kv-memory | too-many-tries | named | FAIL | pnpm check exited 1 | 9.3 | 33 | $1.53 |
| feature-flags, kv, kv-memory | gradual-rollout | named | PASS | static checks and pnpm check (no probe) | 11.9 | 42 | $1.67 |
| ci | pull-request-checks | named | PASS | static checks and pnpm check (no probe) | 12.2 | 32 | $1.26 |
| infra-ci-deploy | deploy-on-push | named | PASS | static checks and pnpm check (no probe) | 5.9 | 19 | $0.94 |

## Waiting

- none

## Part 2

The 2-hour limit stopped this part while `organization-keys` ran, so the harness wrote no `wire.md`. These rows come from the run log, and the minutes, turns and cost come from each task's transcript.

Stage: wire
Revision: d5c8b6209304e3f01622b1f9527ef2954aac55d8
Tree: dirty
Run: wire-2026-12-08t21-31-48-452z
Agent: claude.ts --model claude-opus-5-5 --effort medium
Base: 39146f3e96e85a15
Wiring selection: secrets-from-infisical browser-flows charge-local charge-by-hand charge-bkash-checkout charge-sslcommerz queue-local queue-cloudflare-jobs text-local text-bulksmsdhaka text-khudebarta text-whiteinfobd storage-local storage-r2 user-attachments plans-local plans-stripe organizations tenant-isolation organization-keys
Time: about 120 min, stopped at the limit
Tasks: 20 run, 16 PASS, 3 FAIL, 1 without a result
Cost: $39.74, the sum of what each finished agent call reported

| Module | Case | Why | Result | Detail | Minutes | Turns | Cost |
|--------|------|-----|--------|--------|---------|-------|------|
| env-infisical | secrets-from-infisical | named | PASS | static checks and pnpm check (no probe) | 5.1 | 19 | $0.99 |
| e2e | browser-flows | named | PASS | static checks and pnpm check (no probe) | 12.8 | 27 | $1.25 |
| payment, payment-console | charge-local | named | PASS | static checks and pnpm check (no probe) | 6.1 | 19 | $0.76 |
| payment, payment-manual | charge-by-hand | named | FAIL | saasaloy.json lacks payment, payment-manual; .env.example lacks PAYMENT_PROVIDER; PAYMENT_PROVIDER is not manual in packages/env/.env (unset), and the reply does not say to set it | 16.9 | 74 | $5.36 |
| payment, payment-bkash, kv, kv-memory, queue, queue-memory | charge-bkash-checkout | named | FAIL | pnpm check exited 1 | 10.5 | 45 | $2.23 |
| payment, payment-sslcommerz | charge-sslcommerz | named | PASS | static checks and pnpm check (no probe) | 10.4 | 38 | $1.95 |
| queue, queue-memory | queue-local | named | FAIL | probe did not print "jobs ok" (got: jobs pending) | 6.4 | 20 | $1.16 |
| queue, queue-cloudflare | queue-cloudflare-jobs | named | PASS | static checks and pnpm check (no probe) | 6.2 | 20 | $0.99 |
| sms, sms-console | text-local | named | PASS | static checks and pnpm check (no probe) | 5.5 | 18 | $0.74 |
| sms, sms-bulksmsdhaka | text-bulksmsdhaka | named | PASS | static checks and pnpm check (no probe) | 11.6 | 29 | $1.27 |
| sms, sms-khudebarta | text-khudebarta | named | PASS | static checks and pnpm check (no probe) | 9.2 | 24 | $1.03 |
| sms, sms-whiteinfobd | text-whiteinfobd | named | PASS | static checks and pnpm check (no probe) | 12.8 | 37 | $1.52 |
| storage, storage-memory | storage-local | named | PASS | static checks, pnpm check and probe "files ok" | 6.2 | 17 | $0.82 |
| storage, storage-cloudflare | storage-r2 | named | PASS | static checks and pnpm check (no probe) | 7.2 | 23 | $0.98 |
| file-uploads, storage, storage-memory | user-attachments | named | PASS | static checks and pnpm check (no probe) | 16.3 | 85 | $5.16 |
| subscription, subscription-console, queue, queue-memory | plans-local | named | PASS | static checks and pnpm check (no probe) | 16.9 | 82 | $4.12 |
| subscription, subscription-stripe, queue, queue-memory | plans-stripe | named | PASS | static checks and pnpm check (no probe) | 13.7 | 74 | $3.88 |
| teams | organizations | named | PASS | static checks and pnpm check (no probe) | 15.6 | 70 | $3.50 |
| multitenant, teams | tenant-isolation | named | PASS | static checks and pnpm check (no probe) | 10.5 | 51 | $2.00 |
| api-keys-organization, multitenant, teams | organization-keys | named | NO RESULT | stopped by the 2-hour limit of the background command | - | - | - |
