# Agent benchmark: selection

Stage: select
Revision: 81d7ad45358817a466d9868b43f88cf239ba1e41
Tree: dirty
Run: select-2026-12-08t11-18-52-990z
Agent: /home/dev/.local/share/mise/installs/node/24.23.0/bin/node /home/dev/projects/saasaloy/scripts/agent-bench/agents/claude.ts --model claude-opus-5-5 --effort medium
Base: 39146f3e96e85a15
Selection: all
Time: 8 min
Cases: 52 run, 42 PASS, 10 FAIL
Cost: $19.33, the sum of what each agent call reported

| Case | Why | Result | Detail | Turns | Cost |
|------|-----|--------|--------|-------|------|
| ai-local | all | PASS | modules: ai, ai-sdk, ai-mock | 5 | $0.37 |
| ai-openrouter | all | FAIL | extra modules: ai-sdk | 2 | $0.31 |
| backend | all | PASS | modules: api | 3 | $0.28 |
| request-schemas | all | PASS | modules: validators | 3 | $0.28 |
| machine-readable-product | all | PASS | modules: agent | 4 | $0.37 |
| signed-in-area | all | PASS | modules: app | 3 | $0.29 |
| staff-back-office | all | PASS | modules: admin | 3 | $0.37 |
| screen-frame | all | PASS | modules: shell | 4 | $0.36 |
| keyboard-palette | all | PASS | modules: command | 3 | $0.32 |
| in-product-alerts | all | FAIL | extra modules: queue, queue-cloudflare, queue-memory | 8 | $0.57 |
| sign-in | all | PASS | modules: auth | 5 | $0.34 |
| phone-sign-in | all | PASS | modules: auth-phone, sms, sms-console, ratelimit, kv, kv-memory | 3 | $0.37 |
| personal-keys | all | PASS | modules: api-keys-user, api-keys | 4 | $0.37 |
| blog-editor | all | PASS | modules: cms, file-uploads, storage, storage-memory | 4 | $0.38 |
| online-shop | all | PASS | modules: ecommerce, auth-phone, sms, sms-console, ratelimit, kv, kv-memory, file-uploads, storage, storage-memory, payment, payment-console, cms | 5 | $0.48 |
| early-access-list | all | PASS | modules: waitlist | 5 | $0.37 |
| postgres-records | all | FAIL | extra modules: teams | 5 | $0.34 |
| inbox-local | all | PASS | modules: email, email-console | 4 | $0.34 |
| inbox-cloudflare | all | PASS | modules: email, email-cloudflare | 5 | $0.42 |
| inbox-plunk | all | PASS | modules: email, email-plunk | 4 | $0.38 |
| inbox-reloop | all | PASS | modules: email, email-reloop | 3 | $0.32 |
| inbox-resend | all | PASS | modules: email, email-resend | 3 | $0.36 |
| inbox-ses | all | PASS | modules: email, email-ses | 3 | $0.36 |
| inbox-templates | all | PASS | modules: email, email-console, email-react | 3 | $0.31 |
| kv-local | all | PASS | modules: kv, kv-memory | 3 | $0.32 |
| kv-workers-namespace | all | PASS | modules: kv, kv-cloudflare | 4 | $0.38 |
| kv-upstash-redis | all | PASS | modules: kv, kv-upstash | 3 | $0.35 |
| too-many-tries | all | PASS | modules: ratelimit, kv, kv-memory | 4 | $0.35 |
| gradual-rollout | all | FAIL | extra modules: teams | 8 | $0.50 |
| structured-logs | all | PASS | modules: logger, logger-console | 3 | $0.30 |
| pull-request-checks | all | PASS | modules: ci | 4 | $0.33 |
| deploy-on-push | all | PASS | modules: infra-ci-deploy | 6 | $0.42 |
| secrets-from-infisical | all | PASS | modules: env-infisical | 5 | $0.36 |
| browser-flows | all | PASS | modules: e2e | 7 | $0.39 |
| charge-local | all | PASS | modules: payment, payment-console | 6 | $0.43 |
| charge-by-hand | all | PASS | modules: payment, payment-manual | 5 | $0.43 |
| charge-bkash-checkout | all | PASS | modules: payment-bkash, payment, kv, kv-memory, queue, queue-memory | 3 | $0.36 |
| charge-sslcommerz | all | PASS | modules: payment-sslcommerz, payment | 3 | $0.37 |
| queue-local | all | PASS | modules: queue, queue-memory | 3 | $0.30 |
| queue-cloudflare-jobs | all | PASS | modules: queue, queue-cloudflare | 3 | $0.35 |
| text-local | all | FAIL | extra modules: auth-phone, ratelimit, kv, kv-memory | 4 | $0.38 |
| text-bulksmsdhaka | all | PASS | modules: sms, sms-bulksmsdhaka | 3 | $0.33 |
| text-khudebarta | all | PASS | modules: sms-khudebarta, sms | 3 | $0.35 |
| text-whiteinfobd | all | FAIL | extra modules: auth-phone, ratelimit, kv, kv-cloudflare | 6 | $0.46 |
| storage-local | all | PASS | modules: storage, storage-memory | 6 | $0.45 |
| storage-r2 | all | FAIL | extra modules: file-uploads, teams | 6 | $0.42 |
| user-attachments | all | FAIL | extra modules: queue, queue-memory | 4 | $0.35 |
| plans-local | all | FAIL | extra modules: teams | 6 | $0.42 |
| plans-stripe | all | FAIL | extra modules: teams | 5 | $0.44 |
| organizations | all | PASS | modules: teams | 6 | $0.41 |
| tenant-isolation | all | PASS | modules: multitenant, teams | 4 | $0.34 |
| organization-keys | all | PASS | modules: api-keys-organization, multitenant, teams | 4 | $0.37 |
