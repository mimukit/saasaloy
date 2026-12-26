# Deploy to Cloudflare

One command deploys the whole project:

```saasaloy-command task=deploy
pnpm deploy:production
```

It checks the branch, the tree, origin, CI and new migrations, then every production value. Then it builds and deploys each Worker with wrangler, one at a time in a fixed order, requests the live hosts, and tags the commit. Preview all of it with `pnpm deploy:production --dry-run`, which builds, uploads, migrates and tags nothing. The secrets go up with the code, and wrangler creates the KV, R2 and queue resources the first time. The Postgres database is the one resource wrangler does not create: it lives at a Postgres host such as Neon. There is no Pulumi stack, no extra module and no staging environment. Production is the only target.

## For agents

Commit and push first. Run the dry run, report what it lists, and run the deploy only after the owner says so in this session.

```saasaloy-command task=deploy
pnpm deploy:production --dry-run
pnpm deploy:production
```

To confirm success, run `git tag --points-at HEAD --list "deploy-*"`. It prints the deploy tag the run pushed.

## Before you begin

- **A Cloudflare account.** Nothing up to this point needed one: `saasaloy init` and `saasaloy add` touch no cloud service.
- **A Postgres database**, once the project has `database-postgres`. [Neon's free tier](https://neon.com/pricing) needs no credit card. Put its connection string in the production `DATABASE_URL`.
- **No global install.** `wrangler` is a devDependency of every deployable workspace, so `pnpm install` already put it there.
- **Credentials.** Either set `CLOUDFLARE_API_TOKEN` (and `CLOUDFLARE_ACCOUNT_ID` when the token reaches more than one account), or log in once with `pnpm --filter @repo/web exec wrangler login`. The deploy stops before any build when it finds neither. The token needs Workers Scripts edit, plus Workers KV Storage, Workers R2 Storage and Queues edit for whichever of those the project uses.
- **Production values.** With the default `local` value source, create `packages/env/.env.prod`. It is gitignored. Copy the keys from `packages/env/.env.example` and give each its production value, `PUBLIC_SITE_URL` and `PUBLIC_API_URL` included. With `env-infisical`, put them in Infisical's `prod` environment and run with `ENV_SOURCE=infisical`. The dev file, `packages/env/.env`, is never read by a deploy.

## What `pnpm deploy:production` does

`pnpm release` runs before this command and tags the release commit `v<version>`. The deploy names that version in its output and its tag message, and warns when HEAD is not a release commit.

The command runs `packages/tooling/src/deploy-production.ts`. It stops at the first failure, and only a run where every step passed writes a tag ([ADR 0048](../../adr/0048-adr-production-deploy-is-gated-ordered-and-tagged-2026-10-23.md)).

1. **Gates.** Each reads its setting from `packages/tooling/src/deploy.config.ts`, a file the project owns:
   - the branch is on the `branches` list (`main` and `hotfix-*` by default),
   - the tree is clean,
   - HEAD is the same commit as its branch on origin,
   - the `ciWorkflow` run on HEAD passed. The gate is off until the config names a workflow, and the run says so,
   - no file matching `migrations` (`packages/db/migrations/*.sql`) changed since the last deploy tag, unless you pass `--migrate`. With no tag yet, every migration file counts as new.

   A failed gate stops the run before anything builds, and every message ends with the command that clears it.
2. **Env check.** `node packages/env/src/deploy.ts --check` loads the production values of every service and exits non-zero, naming each blank key, when one is missing. A provider's key that carries `# @required-when` in `packages/env/.env.example` counts only while its condition holds, so a blank `PLUNK_API_KEY` stops the deploy under `EMAIL_PROVIDER=plunk` and passes under `console`.
3. **Migration**, with `--migrate` only: `pnpm --filter @repo/db run db:prod:migrate`. It dumps the production database first, then applies the pending migrations. A failed or empty dump stops the migration. No deploy migrates without the flag.
4. **Workers**, one at a time, lowest `order` first from `DEPLOY_TARGETS` in `packages/tooling/src/targets.ts`: `api` (10), `admin` (20), `app` (25), `web` (30), for the workspaces the project has. The base ships only the `web` row. Each module adds its own row to `targets.generated.ts`, which the CLI writes on every run and `DEPLOY_TARGETS` spreads. A workspace under `apps/` with a `wrangler.jsonc` and a `deploy` script but no row stops the run. Each Worker runs `pnpm --filter <package> run deploy`, which is `env-deploy <service>`:
   - load that service's production values and the Cloudflare credentials into memory,
   - run `pnpm run build` with them in the environment, so the bundle inlines the production `PUBLIC_*` values while `apps/*/.env` keeps its dev values,
   - write the Worker's secrets to a `0600` file under the OS temp directory,
   - run `wrangler deploy --secrets-file <file>`, and delete the file whether that passed or failed.
5. **Smoke checks.** Each `SMOKE_CHECKS` row, the base's in `targets.ts` and each module's in `targets.generated.ts`, is requested on every custom domain of its service, three tries 5 seconds apart. The host comes from a `routes[]` entry with `custom_domain: true` in the Worker's `wrangler.jsonc`. A service with no custom domain gets no check, and the run says so.
6. **Tag.** HEAD gets an annotated `deploy-<UTC yyyymmdd-hhmm>` tag, pushed to origin. The newest tag is what is live, and `git log <tag>..main` lists what the next deploy ships.

A variable your shell exports wins over the value source, for both the check and the build. That is how CI passes the Cloudflare credentials. To deploy from GitHub Actions on every push to `main`, run `saasaloy add infra-ci-deploy`; its skill lists the repository secrets to set.

What lands in the secrets file: the service's values, minus every `CLOUDFLARE_*` key, minus each key the Worker's `wrangler.jsonc` already sets in `vars`, minus empty values. An assets-only Worker gets no secrets file.

## What is deployable

| Workspace | Comes from | Worker config | Deploys |
|---|---|---|---|
| `apps/web` | the base, always present | `apps/web/wrangler.jsonc` | Astro's `dist/client` as Workers static assets, no Worker code |
| `apps/api` | `saasaloy add api` (or anything that depends on it) | `apps/api/wrangler.jsonc` | the Hono Worker at `src/worker.ts`, with its secrets |
| `apps/admin` | `saasaloy add admin` | `apps/admin/wrangler.jsonc` | the Vite-built admin SPA as Workers static assets |
| `apps/app` | `saasaloy add app` | `apps/app/wrangler.jsonc` | the Vite-built customer app as Workers static assets |

`apps/mobile` (`saasaloy add mobile`) is not deployable here. It has no `wrangler.jsonc` and no `deploy` script, so `pnpm deploy:production` passes it by; the app reaches phones through the app stores. `saasaloy add mobile-eas` builds it with EAS and sends it to the Play internal track from a GitHub Actions workflow, and adds a `/.well-known/assetlinks.json` route to `apps/web`, which deploys with the web Worker.

A project that only ran `saasaloy init` has one Worker, `<project-name>-web`, and `pnpm deploy:production` prints its `workers.dev` URL.

`apps/web/wrangler.jsonc` is not the file that deploys. The build writes `.wrangler/deploy/config.json`, which redirects wrangler to the config the Cloudflare adapter generates at `dist/client/wrangler.json`, and wrangler prints "Using redirected Wrangler configuration" when it does. `env-deploy` reads the same redirect to decide which keys are `vars`.

Each Worker name starts with the project name, as in `<project>-api`, so two projects in one account do not deploy over each other.

## Preview, deploy one Worker, and the other flags

```bash
pnpm deploy:production --dry-run                    # every gate, the order, the smoke checks, the env check
pnpm deploy:production --migrate                    # run the production migration before the first Worker
pnpm deploy:production --skip-ci "<reason>"         # pass the CI gate while GitHub Actions is down
pnpm deploy:production --wait-ci                    # check the other gates, then wait for CI to pass
pnpm deploy:production --only api                   # one Worker and its smoke checks, no tag
pnpm --filter @repo/web run deploy -- --dry-run     # build one Worker with production values, upload nothing
```

The dry run prints the last deploy tag, the commits since it, every gate, the deploy order and the smoke URLs. It exits 0 and ends with the list of what would stop a real run. `--skip-ci` puts its reason in the tag message. `--wait-ci` reads CI every 15 seconds for up to 30 minutes, and it cannot join `--skip-ci`. `--only` writes no tag, because the tag means every Worker runs that commit. Deploying with `pnpm --filter <package> run deploy` alone skips the gates, the order and the tag.

The generated project ships the `saasaloy-deploy` skill for an agent: it runs the dry run, reports, and deploys only after the owner says so in the same session. It also ships `docs/runbook-deploy.md`, a runbook the project fills in with its own first deploy, hosting and data restore steps.

## Resources

Wrangler creates a missing resource on deploy and reuses it on the next one. Each name starts with the project name `saasaloy add` read from `saasaloy.json`, shown here as `<project>`, so two projects share one Cloudflare account without touching each other's Workers or data. A project that installed a module before the prefix existed keeps the names already in its files.

- **`database-postgres`**: no Cloudflare resource. The database lives at the Postgres host, and the `DATABASE_URL` secret names it. Create it at the host before the first `pnpm deploy:production --migrate`. A `HYPERDRIVE` binding is an opt-in; the `saasaloy-database-postgres` skill covers it.
- **`kv-cloudflare`**: a namespace titled `<worker name>-kv`. A later deploy reuses the namespace the deployed Worker already holds.
- **`storage-cloudflare`**: the R2 bucket named in `bucket_name` (`<project>-storage`).
- **`queue-cloudflare`**: both queues, `<project>-jobs` and `<project>-jobs-dlq`. The Workers Free plan includes Queues, with 10,000 operations a day and 24-hour message retention ([Queues pricing](https://developers.cloudflare.com/queues/platform/pricing/), read 2026-12-26).

A deploy in an interactive terminal offers to write the new ids back into `wrangler.jsonc`. Keep them or discard them; later deploys work either way.

Two kinds of setup stay manual:

- **`email-cloudflare`** needs a Workers paid plan and a domain onboarded in the dashboard. An unverified sender fails with `sender_not_verified`.
- **`email-plunk`, `email-reloop`, `email-resend` and `email-ses`** need an account at the vendor and the `EMAIL_FROM` domain verified there. `email-ses` reports an unverified sender as `sender_not_verified`; the others keep the vendor's code in `providerCode`.
- **`sms-whiteinfobd`** needs the caller's IP whitelisted at White Info BD. A deployed Worker has no fixed outbound IP, so every send fails with `account_error` and `providerCode: "2003"` until the account drops the whitelist or `WHITEINFOBD_API_URL` points at a relay with a fixed IP. The sms runbook's "Fixed egress IP" section has the steps.
- **`sms-bulksmsdhaka`** needs IP whitelisting off on the Bulk SMS Dhaka account. A deployed Worker has no fixed outbound IP, so with the whitelist on every send fails with `account_error` and `providerCode: "IP_NOT_ALLOWED"`. The sms runbook's "IP whitelist" section has the steps.
- **`sms-growaloy`** needs the Growaloy organization's verification (KYC) approved and wallet balance. Until Growaloy approves the organization, every real send fails with `account_error` and `providerCode: "verification_required"`. The sms runbook's "Growaloy (Bangladesh)" section has a dry run that checks the key first.
- **`subscription-stripe`** needs a webhook endpoint registered at Stripe, pointing at `https://<your-api>/auth/stripe/webhook`, and its signing secret in `STRIPE_WEBHOOK_SECRET`.

## Environment variables and secrets

`saasaloy add` prints the variables a module needs, and `saasaloy env` fills in the local dev file. `saasaloy env --check` reports what is still missing. For production, `node packages/env/src/deploy.ts --check` is the gate, and `pnpm deploy:production` runs it for you. [The environment reference](../generated/env.md) lists every variable of every module. The ones a first deploy meets:

| Module | Variables |
|---|---|
| base (`deploy`) | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` |
| `api` | `CORS_ORIGINS` |
| `admin`, `app` | `PUBLIC_API_URL` |
| `mobile` | `MOBILE_MIN_BUILD` on the api, optional; `EXPO_PUBLIC_API_URL` goes into the app build, not the Worker, but the env check still stops on a blank production value |
| `auth` | `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `COOKIE_DOMAIN` |
| `email` | `EMAIL_PROVIDER`, `EMAIL_FROM` |
| `sms` | `SMS_PROVIDER`, `SMS_FROM` |
| `logger` | `LOGGER_PROVIDER`, `LOG_LEVEL` |
| `queue` | `QUEUE_PROVIDER` |
| `kv` | `KV_PROVIDER`, `KV_KEY_PREFIX` |
| `storage` | `STORAGE_PROVIDER`, `STORAGE_URL_SECRET`, `STORAGE_PROXY_URL` |
| `storage-cloudflare` | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` |
| `email-plunk` | `PLUNK_API_KEY`, `PLUNK_API_URL` |
| `email-reloop` | `RELOOP_API_KEY`, `RELOOP_API_URL` |
| `email-resend` | `RESEND_API_KEY` |
| `email-ses` | `SES_REGION`, `SES_ACCESS_KEY_ID`, `SES_SECRET_ACCESS_KEY` |
| `payment` | `PAYMENT_PROVIDER`, `PAYMENT_APP_URL` |
| `subscription` | `SUBSCRIPTION_PROVIDER`, `SUBSCRIPTION_APP_URL` |
| `subscription-stripe` | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` |
| `ai` | `AI_PROVIDER`, `AI_MODEL` |
| `ai-gateway` | `AI_GATEWAY_URL`, `AI_GATEWAY_API_KEY`, `AI_GATEWAY_HEADERS` |
| `database-postgres` | `DATABASE_URL` |
| `waitlist` | `PUBLIC_API_URL` |

`BETTER_AUTH_SECRET` is marked blank on purpose, because local dev on a loopback `BETTER_AUTH_URL` runs without one, so the check lets it through. In production it is required: `auth` throws while the Worker initializes when it is unset, and `wrangler deploy` reports that startup failure. Set it in the production values.

A provider's own keys are conditional keys. They may stay blank while the `<CAP>_PROVIDER` key selects another provider, and the check refuses them while it selects theirs. For example, `PLUNK_API_KEY` is required while `EMAIL_PROVIDER=plunk`, and `EMAIL_FROM` while `EMAIL_PROVIDER!=console`. The Optional column of [the environment reference](../generated/env.md) names each condition.

No sign-up becomes the first superadmin. Make one before the api origin is public: `pnpm db:prod:superadmin --email <you>`.

## When a deploy fails partway

The run stops at the failed step and writes no tag. A Worker that deployed before the failure stays live, so a run can leave the api on the new version and the web app on the old one, or a migration applied with the old api still serving.

### Roll back

The run prints a rollback command for each Worker it deployed:

```saasaloy-command task=deploy section="Roll back"
pnpm --filter @repo/api exec env-deploy --run api -- wrangler rollback
```

`wrangler deployments list` in the same form shows the history. A failed smoke check also prints these lines, after every Worker is live. Two rules keep a partial deploy survivable:

- **Keep migrations backward compatible**, so the old api reads the new schema. A code rollback does not undo a migration.
- **Never move or delete a deploy tag.** After a rollback the live code is the previous tag's commit again. Revert the bad commit on `main`, and the next deploy tags the revert.

When the tag push fails, the Workers stay live and the tag stays local. Run `git push origin <tag>`.

Fix the cause and run `pnpm deploy:production` again. Every Worker redeploys on every run.

## Removing a secret

`--secrets-file` only adds. A key you delete from the value source stays on the Worker. Remove it by hand from the workspace that owns it:

```bash
pnpm --filter @repo/api exec wrangler secret delete OLD_KEY
```

## Tearing it down

There is no command that destroys a project. Each piece goes with its own wrangler command, run from a workspace that has wrangler, in this order. With `queue-cloudflare`, remove the api Worker as the queue's consumer first: Cloudflare refuses to delete a Worker that consumes a queue, and refuses to delete a queue that a Worker still binds.

```bash
pnpm --filter @repo/api exec wrangler queues consumer remove <project>-jobs <project>-api   # queue-cloudflare only
pnpm --filter @repo/api exec wrangler delete                          # the api Worker
pnpm --filter @repo/web exec wrangler delete                          # the web Worker
pnpm --filter @repo/api exec wrangler kv namespace list               # find the KV namespace id
pnpm --filter @repo/api exec wrangler kv namespace delete --namespace-id <id>
pnpm --filter @repo/api exec wrangler r2 bucket delete <project>-storage    # the bucket must be empty
pnpm --filter @repo/api exec wrangler queues delete <project>-jobs
pnpm --filter @repo/api exec wrangler queues delete <project>-jobs-dlq
```

Delete the Postgres database at its host, such as the project in the Neon console. Every one of these deletes data that no backup in this repo holds.

## Coming from the `infra` module

A project scaffolded before this flow may still have an `infra/` workspace and a Pulumi state directory. `saasaloy doctor` reports it. Follow [Move off the infra module](../runbooks/move-off-the-infra-module.md), and never run `pulumi destroy`: it deletes the live Workers and their data.

## Related

- [Getting started](../getting-started.md): build and run the project locally first.
- [Add a module](add-a-module.md): installing `api` and `database` in the first place.
- [Architecture](../architecture.md): why the CLI stops at copying files in.

_The gated flow was checked against branch `issue-234-gate-order-and-tag-the-production-deploy` on 2026-10-23 with `pnpm deploy:production --dry-run` in a generated project; no live deploy ran. Checked against branch `issue-198` on 2026-10-21 with live deploys to a disposable Cloudflare account: the landing page, and a project with `api`, the database driver of that time (since removed, see [Why Postgres, not D1](../why-postgres.md)), `auth`, `kv-cloudflare` and `queue-cloudflare`. The teardown above ran in this order. R2 and the `infra` runbook were not run live._

_Verified against `main`@`9c25fd4d` on 2026-12-24._
