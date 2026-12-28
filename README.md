<img width="2400" height="800" alt="saasaloy-banner" src="https://github.com/user-attachments/assets/8a95e16d-0703-4031-8c07-b2b351f9c24f" />


# Saasaloy

**Open source, composable SaaS starter kit for Cloudflare.** A CLI plus a module registry, not a boilerplate. You scaffold a small base, then copy in the API, database, auth, subscription and product features one command at a time, as source files you own. Think shadcn/ui for a full-stack SaaS.

[![Node compatibility](https://img.shields.io/node/v/saasaloy?style=flat-square&logo=nodedotjs&logoColor=white&label=Node&labelColor=0B2253&color=315FE8)](https://www.npmjs.com/package/saasaloy)
[![npm version](https://img.shields.io/npm/v/saasaloy?style=flat-square&logo=npm&logoColor=white&labelColor=0B2253&color=315FE8)](https://www.npmjs.com/package/saasaloy)
[![Module count](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fmimukit%2Fsaasaloy%2Fmain%2Fapps%2Fweb%2Fpublic%2Fbadges.json&query=%24.modules&label=modules&style=flat-square&logo=github&logoColor=white&labelColor=101722&color=315FE8)](https://saasaloy.com/#catalog)
[![Monthly downloads](https://img.shields.io/npm/dm/saasaloy?style=flat-square&logo=npm&logoColor=white&label=downloads%2Fmonth&labelColor=0B2253&color=315FE8)](https://www.npmjs.com/package/saasaloy)
[![CI](https://img.shields.io/github/actions/workflow/status/mimukit/saasaloy/ci.yml?branch=main&event=push&style=flat-square&logo=githubactions&logoColor=white&label=CI&labelColor=0B2253)](https://github.com/mimukit/saasaloy/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-315FE8?style=flat-square&logo=opensourceinitiative&logoColor=white&labelColor=0B2253)](LICENSE.md)

> [!TIP]
> **Are you an AI agent?** Read [`llms.txt`](llms.txt) first. It gives the one path to build a product with Saasaloy: `init`, product approval, design approval and the build. To change Saasaloy itself, read [`AGENTS.md`](AGENTS.md).


## Why Saasaloy exists

You know the feeling. It is Saturday morning, you have an idea, and you are sure about it. You open a terminal to build the landing page. Three hours later you are wiring up OAuth callbacks, picking an ORM, arguing with yourself about multi-tenancy, and the landing page does not exist yet. By Sunday night you have a login screen, an empty admin panel and no idea whether a single person wants the product.

Every technical founder has a folder of dead SaaS projects. Open one. There is a polished auth flow, a role system, a Stripe webhook handler with retries, a multi-tenant schema with careful indexes. But there are no real users. The idea was never tested because the builder spent the first month building the parts every SaaS needs and never reached the part that made this one different.

In the age of AI, a vibe-coded demo takes an afternoon. A production-grade SaaS still takes the same components it always did: API, database, auth, admin, teams, subscription, email, jobs, rate limits. Each one has to be crafted with precision. None of them proves that your idea is worth building.

The ready-made boilerplates promise to fix this, and they make it worse. You clone one and inherit forty features, twelve environment variables and someone else's opinions about subscription, all on a day when the only thing you need is a form that collects email addresses. You spend the first week deleting code instead of testing an idea.

Saasaloy starts the other way around. Saasaloy is built on one rule: a SaaS has stages, and the code scaffold should match the stage. `saasaloy init` gives you a landing page and nothing else. Proably then add a waitlist module to collect potential customer's data. When the waitlist fills up, you add auth to make them registered users. When users ask for a team account, you add teams and tenancy. When someone wants to pay, you add subscription. Every module is production-grade code copied into your repo, arriving on the day the product earns it, and not one day sooner.

The second philosophy is that validation stage of a SaaS idea should be free. Saasaloy is Cloudflare-native serverless architecture by default, it runs on Cloudflare by default because you never should be worried about server managment and cost just to explore your SaaS ideas. Workers, Hyperdrive, KV and R2 have free plans, and [Neon's free Postgres tier](https://neon.com/pricing) gives each project 1 GB and 100 compute hours a month with no credit card. That keeps most modules on free tiers, so you can go from a Saturday idea to a first paying customer with a hosting bill close to zero.

Cloudflare is the default, not the cage. Every vendor sits behind a swappable provider, and every capability ships a console or in-memory version so you can build the whole thing offline, with no cloud account at all.

These are the reasons behind the born of Saasaloy.

## How it works

- **You own the code.** Nothing is imported from a Saasaloy package at runtime. The CLI writes files into your repo and gets out of the way. Edit anything.
- **Start small, add on demand.** `saasaloy init` gives you an Astro landing page and a UI package. Everything else arrives with `saasaloy add <module>`, with its dependencies resolved and installed first.
- **Swappable providers.** `email`, `sms`, `push`, `queue`, `kv`, `storage`, `logger` and `subscription` each expose one interface. Pick the vendor with a `*_PROVIDER` env var, or drop in a `-console` or `-memory` provider for local work.
- **Agent-native.** Every generated project ships `AGENTS.md`, `CLAUDE.md`, a `DESIGN.md` contract, and a skill per installed module for Claude Code and other coding agents.
- **Reversible and updatable.** `saasaloy remove` renders the project without a module and deletes the files you never edited. `saasaloy update` moves the base and every module to a newer release and merges the files you edited three ways, with conflict markers where both sides changed the same lines.

The full picture of how the CLI, the registry and a generated project fit together is in [Architecture](docs/wiki/architecture.md).

## Quick start

> [!WARNING]
> **Saasaloy is at a very early stage.** It is a working proof of concept, not a finished product. Use it at your own risk, and do not build a production project on it yet. The CLI, the module contracts, the generated code and the conventions can all change or break between releases until a stable `1.x.x` version ships. Pin the version you install, read the changelog before you update, and expect to do some manual merging along the way.

Requires Node 24.15.0+ and pnpm 11+. No Cloudflare account is needed until you deploy.

```bash
npm install -g saasaloy
# or: pnpm add -g saasaloy, or prefix commands with npx

saasaloy init my-app
cd my-app
pnpm install

pnpm dev

# landing page on http://localhost:3000
```

Or tell your agent:

> Create a new Saasaloy project in a new empty directory. Fetch https://saasaloy.com/docs/getting-started.md and follow its For agents section.

Then add modules as the product grows:

```bash
saasaloy list
# what the registry offers, and what you already have

saasaloy add waitlist
# pulls api, validators and database, then asks for a database driver

saasaloy add admin
# pulls auth, then an auth-gated admin SPA
```

`saasaloy add <name> --dry-run` prints what a module would do to your project before it does it.

Full walkthrough: [Getting started](docs/wiki/getting-started.md), then [Make the project yours](docs/wiki/how-to/make-it-yours.md) for the bundled skills that write your product brief, landing copy and theme.

To have an AI agent interview you, prepare a design for approval and then build the MVP, see [Build with an agent](docs/wiki/how-to/build-with-an-agent.md). An agent starts from [`llms.txt`](llms.txt).

## What a built product gives to agents

A product that the build makes is usable by AI agents as well as by people. Its api serves an OpenAPI document at `/openapi.json`, an MCP server at `/mcp`, a Server Card at `/mcp/server-card` and an `llms.txt` that names them. The web app serves its own `/llms.txt`, `/llms-full.txt` and a Markdown copy of each public page.

Each action of each entity the build makes is an MCP tool. An agent signs in with an API key that the product issues to a user, and the key's scopes limit it: `books:read`, `books:write`, and a separate `books:delete` that a new key leaves off. A call runs the same route a screen calls, with the same checks. Admin, auth and payment callback routes are never tools. `pnpm agent:audit` checks these files and the MCP server on the running product. The `agent` module does this, and you can remove it.

## A project through its stages

| Stage | What you need | What you add |
|---|---|---|
| Validate the idea | a landing page and a waitlist | `init`, then `waitlist` |
| Build the MVP | sign-in, a customer app, an admin app, transactional email, access for AI agents | `auth`, `app`, `admin`, `email` + a provider, `agent` + `api-keys-user` |
| Onboard teams | organizations, tenant isolation, roles | `teams`, `multitenant` |
| Charge money | subscriptions, plan limits, webhooks | `subscription`, `subscription-stripe` |
| Scale the backend | jobs, caching, files, rate limits, API access | `queue`, `kv`, `storage`, `ratelimit`, `api-keys` |

Each row installs on top of the previous one. Nothing from a later row lands in your repo until you ask for it.

## The stack

| Concern | Choice |
|---|---|
| Marketing site (`apps/web`) | Astro on Workers static assets |
| App (`apps/admin`) | TanStack Router + Vite SPA |
| Mobile app (`apps/mobile`) | Expo and React Native, with NativeWind |
| Backend (`apps/api`) | Hono on Cloudflare Workers |
| Database | Drizzle ORM on Postgres |
| Auth | Better Auth |
| Subscription | Stripe, or a console provider |
| Email | Cloudflare Email Sending, Plunk, Reloop, Resend, Amazon SES, or a console logger |
| Storage | Cloudflare R2, or in memory |
| Background work | Cloudflare Queues and Cron Triggers, or an in-process runner |
| Deploy | wrangler, through `pnpm deploy:production` |
| Monorepo | Turborepo + pnpm |

## Modules

Modules come in tiers. A **capability** scaffolds a workspace and sets conventions. A **feature** drops files into those conventions. A **provider** supplies one implementation behind a capability's interface and is picked at runtime. A **driver** supplies the connection half of a stateful capability, and only one may be installed.

| Tier | Modules |
|---|---|
| Capability | `api`, `database`, `validators`, `logger`, `auth`, `admin`, `mobile`, `agent`, `email`, `sms`, `queue`, `kv`, `storage`, `subscription`, `payment`, `push`, `ai` |
| Feature | `waitlist`, `teams`, `multitenant`, `api-keys`, `email-react`, `ratelimit`, `feature-flags`, `command`, `notification`, `mobile-eas`, `mobile-webview` |
| Provider | `email-console`, `email-cloudflare`, `email-plunk`, `email-reloop`, `email-resend`, `email-ses`, `logger-console`, `sms-console`, `sms-khudebarta`, `sms-whiteinfobd`, `sms-bulksmsdhaka`, `sms-growaloy`, `queue-cloudflare`, `queue-memory`, `kv-cloudflare`, `kv-upstash`, `kv-memory`, `storage-cloudflare`, `storage-memory`, `billing-console`, `billing-stripe`, `payment-console`, `payment-manual`, `payment-bkash`, `payment-sslcommerz`, `push-console`, `push-expo`, `ai-gateway`, `ai-mock` |
| Driver | `database-postgres`, `api-keys-organization`, `api-keys-user`, `ai-sdk` |

What each module gives you and what it depends on is on the [Modules](docs/wiki/modules.md) page. Which ones need a paid Cloudflare plan or a third-party account is in the [Reference](docs/wiki/reference.md#email-providers). The short version: the base, `api`, `database-postgres`, `auth`, `admin`, `waitlist` and `teams` run on the Cloudflare and Neon free tiers, and every local provider runs with no account at all.

The default registry is this repo. `saasaloy add waitlist` fetches `modules/waitlist/` from GitHub at a pinned commit SHA. Any repo with a `modules/` directory can serve as a registry with `saasaloy add owner/repo/<name>`. To publish your own, start at [Contribute a module](docs/wiki/how-to/contribute-a-module.md).

## Commands

`init`, `add`, `remove`, `update`, `outdated`, `env`, `testing`, `list`, `new`, `doctor` and `skill`. Every command answers `--help`. Flags, exit codes, the coordinate grammar and the project files are in the [Reference](docs/wiki/reference.md).

## Deploy

`pnpm deploy:production` deploys every Worker in the project with wrangler. It starts only from `main` or a `hotfix-*` branch with a clean tree that matches origin, and it stops on a new migration until you pass `--migrate`. It loads the production values from the value source in memory, checks every one of them before anything builds, deploys the Workers one at a time with the api first, requests each live host's smoke checks, and tags the commit `deploy-<UTC time>`. `--dry-run` reports all of it and changes nothing. Each Worker's secrets upload with its code. Wrangler creates the KV, R2 and queue resources on the first deploy. Each deployable workspace keeps its own `wrangler.jsonc` and a `deploy` script that runs `env-deploy <service>`. See [Deploy to Cloudflare](docs/wiki/how-to/deploy-to-cloudflare.md).

## Documentation

Everything lives in [`docs/wiki/`](docs/wiki/index.md). Start with [Getting started](docs/wiki/getting-started.md), then [Modules](docs/wiki/modules.md) and the [Reference](docs/wiki/reference.md). [`CONTEXT.md`](CONTEXT.md) defines the vocabulary, and [`docs/adr/`](docs/adr/) records why the design is what it is, one decision per file.

## Status and roadmap

Saasaloy is pre-1.0 and under active development. Open work, planned modules and known gaps are tracked in the [issues](https://github.com/mimukit/saasaloy/issues). Breaking changes are called out in the [changelog](packages/cli/CHANGELOG.md).

## Contributing

Issues and pull requests are welcome. [`CONTRIBUTING.md`](CONTRIBUTING.md) covers the `.dev/playground`, the lint and test gates, and the dependency update flow.

## License

[MIT](LICENSE.md)
