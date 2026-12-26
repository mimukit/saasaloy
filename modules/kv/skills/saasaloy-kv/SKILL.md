---
name: saasaloy-kv
description: Runbook for the kv capability — a provider-agnostic key-value store in packages/kv with per-provider modules (kv-cloudflare, kv-upstash, kv-memory). Use when caching a value from a route, building a namespaced key, choosing or switching KV_PROVIDER, hitting a TTL floor or a key-size error, registering a rate limit policy, or writing a custom kv provider.
---

# kv — provider-agnostic key-value storage from `packages/kv`

`packages/kv` (`@repo/kv`) is the capability core: a provider registry, a rate limit policy table,
namespaced key building, JSON serialization, and one normalized error type. It has **zero runtime
dependencies** and imports no vendor SDK and no Workers binding. Each provider ships as its own
module — `kv-cloudflare` (Workers KV plus the Rate Limiting binding), `kv-upstash` (Upstash Redis over
HTTPS, with a globally exact limiter) and `kv-memory` (an in-process map for dev and tests) — dropping one file into `src/providers/` and registering itself in the
`providers` array in `src/index.ts`.

Callers import `@repo/kv`, call `createKv(env)`, and never learn which provider is active.

## Providers

| Module | `KV_PROVIDER` | `minTtlSeconds` | Largest value | `consume` | Needs |
|---|---|---|---|---|---|
| `kv-cloudflare` | `cloudflare` | 60 | 25 MiB | yes, through the Rate Limiting binding | a KV namespace, plus the `kv_namespaces` and `ratelimits` entries its patches add to `apps/api/wrangler.jsonc` |
| `kv-upstash` | `upstash` | 1 | 10 MiB, or the `maxValueBytes` option | yes, one global fixed-window count with `remaining` and `resetAt` | an Upstash Redis database, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` and a non-empty `KV_KEY_PREFIX` |
| `kv-memory` | `memory` | 0 | 25 MiB | yes, a real fixed-window count | nothing — no account, no binding, no network |

`kv-memory` is per-isolate. Two `wrangler dev` processes, or two isolates of one deployed Worker, hold two unrelated maps. Use it for development and tests, never for anything shared.

They differ in five ways a test can see, and each one is a way to pass locally and fail in production:

- **Consistency.** `kv-memory` reads back a write on the next line, and so does `kv-upstash`. Workers KV takes up to 60 seconds to reach another location.
- **The TTL floor.** `set(key, value, { ttlSeconds: 5 })` works on `kv-memory` and `kv-upstash`, and throws `invalid_ttl` on `kv-cloudflare`. Nothing rounds.
- **How much `consume` reports.** `kv-memory` and `kv-upstash` fill in `remaining` and `resetAt`. Cloudflare's binding returns `{ success }` alone, so a test asserting on `remaining` is asserting about those two providers, not about the contract.
- **The largest value.** A value between 10 and 25 MiB works on `kv-cloudflare` and `kv-memory`, and throws `too_large` on `kv-upstash`.
- **What a `list` page holds.** `kv-memory` fills every page until the last one. `kv-upstash` passes Redis `SCAN` through, where an empty page can carry a live cursor and one key can come back twice. See "List keys" below.

## Read and write from a route

```ts
// apps/api/src/routes/widgets.ts
import { Hono } from "hono";
import { createKv } from "@repo/kv";

const widgets = new Hono();

widgets.get("/:id", async (c) => {
  const store = createKv(c.env);
  const key = store.key({ namespace: "widget", parts: [c.req.param("id")] });

  const widget = await store.cached(key, 300, () => loadWidget(c.req.param("id")));
  return c.json(widget);
});
```

`get` returns `null` for a key that is absent or expired. A miss is not an error, so there is
nothing to catch on the happy path.

## Build every key with `key()`

Never hand-write a key string. `store.key({ namespace, parts })` produces
`<KV_KEY_PREFIX><namespace>:<part>:<part>`, so two modules that both cache "user 7" cannot collide.

```ts
store.key({ namespace: "session", parts: [userId] }); // "session:u_42"
store.key({ namespace: "flags", parts: ["doc", tenantId] }); // "flags:doc:t_9"
```

Rules the core enforces, all as `KvError` with code `invalid_key`:

- A `:` inside a namespace or a part is refused, not escaped. Pass it as its own part.
- An empty namespace or part is refused.
- A built key over **512 bytes** is refused. The count is UTF-8 bytes, so an emoji costs four.
  Hash the long piece and put the hash in the key.

`KV_KEY_PREFIX` (empty by default) goes in front of everything, which lets a staging and a
production Worker share one namespace. `kv-upstash` requires it: its preset in
`packages/kv/src/env-preset.ts` sits after the core's own keys in `kvPreset.extends`, and the
last declaration of a key wins, so a blank prefix fails `createEnv` once `kv-upstash` is in.

## List keys

```ts
const prefix = store.key({ namespace: "session", parts: ["x"] }).slice(0, -1); // "app:session:"
const keys = new Set<string>();
let cursor: string | undefined;
do {
  const page = await store.list({ prefix, ...(cursor === undefined ? {} : { cursor }) });
  for (const key of page.keys) {
    keys.add(key);
  }
  cursor = page.cursor;
} while (cursor !== undefined);
```

- **`prefix` is the start of the whole stored key, `KV_KEY_PREFIX` included.** Build it from `store.key()`. Nothing adds `KV_KEY_PREFIX` for you, so `list({ prefix: "session:" })` finds no key when the variable is `app:`. It is plain text, never a pattern.
- **Without a `prefix`, the result depends on the provider.** It always holds every key under `KV_KEY_PREFIX`. `kv-cloudflare` returns the whole namespace, which includes the keys of another environment that shares it. `kv-upstash` stays inside `KV_KEY_PREFIX`. Pass a prefix when that matters.
- **`limit` is a hint, never a page size to rely on.** A page can hold more keys, fewer, or none. A value over the provider's maximum is capped, not refused.
- **Page until `complete` is true.** Never stop at an empty or a short page.

## The TTL floor, and why nothing rounds

Every provider declares `minTtlSeconds` — **60 on `kv-cloudflare`**, 1 on `kv-upstash` (Redis `EX` takes whole seconds), 0 on `kv-memory`. A `set` with
a shorter TTL throws `KvError("invalid_ttl")` naming the floor and the provider. It is never
rounded up, because the same call would then expire at a different time on a different provider
with nothing in the logs to say so.

```ts
await store.set(key, value, { ttlSeconds: 60 }); // fine everywhere
await store.set(key, value, { ttlSeconds: 5 }); // throws on kv-cloudflare, works on upstash and memory
```

Omit `ttlSeconds` for an entry that never expires.

## Cache-aside, and what it does not do

`store.cached(key, ttlSeconds, load)` reads, and on a miss runs `load`, writes and returns.

- **No stampede protection.** Two concurrent misses both run `load` and both write. A lock needs
  an atomic compare-and-set, which Workers KV does not have.
- **No stale-while-revalidate.** An expired entry is a plain miss.
- **A `null` from `load` is not written.** A cached `null` reads back the same as a miss, so the
  write would only spend quota. Model "known absent" as a value, such as `{ found: false }`.

On `kv-cloudflare` the 60 second TTL floor plus the 60 second propagation window means a value can
be up to two minutes behind in another location. Cache slow-changing data only. Do not cache-aside
a session, a balance, or anything a user expects to see change straight after their own write.

## Rate limit policies live here

A policy is a **name**, not a counter. `consume` takes the name and the core resolves it against
the table registered in `src/index.ts`:

```ts
const { success, remaining } = await store.consume({ policy: "strict", key: ip });
```

- An unregistered name throws `KvError("not_supported")` naming the registered policies.
- A provider with no `consume` throws `not_supported` naming the provider. Nothing is thrown at
  construction — Workers has no `env` at module scope.
- A refusal is `{ success: false }`, not a throw.
- `remaining` and `resetAt` are **optional**. Cloudflare's Rate Limiting binding returns
  `{ success }` and nothing else, so a caller must send `RateLimit-Remaining` only when the field
  is present rather than invent a number. `kv-upstash` and `kv-memory` both report them.
- **Only `kv-upstash` counts globally.** Cloudflare counts per colo, and `kv-memory` counts per
  isolate. A budget that has to be exact across every request — an API key quota, a paid tier's
  ceiling — needs `KV_PROVIDER=upstash`.

`saasaloy add ratelimit` registers `strict`, `default` and `loose` and ships the Hono middleware.
`kv-cloudflare` ships the matching `RL_STRICT`, `RL_DEFAULT` and `RL_LOOSE` bindings. Adding a fourth policy takes an edit in two places — see "Setting up `kv-cloudflare`" below.

## Errors

One error type, `KvError`, with six codes:

| Code | Raised when |
|---|---|
| `invalid_key` | Empty key, a `:` in a namespace or part, or over 512 bytes. |
| `invalid_ttl` | TTL below the provider's floor, or not a positive whole number. |
| `too_large` | The encoded value is over the provider's `maxValueBytes`, or over 25 MiB. Raised in the core, before any provider call. A provider also raises it when its store refuses a size. |
| `rate_limited` | The provider refused for its own quota — not a `consume` refusal. |
| `not_supported` | No `consume` on the provider, an unregistered policy, or an unstorable value. |
| `provider_error` | Everything else, with the raw failure in `cause` and the vendor code in `providerCode`. |

A missing key is **not** an error. The package never retries; `retryable` is the hook for a caller
to decide.

## Choosing the provider

`KV_PROVIDER` is required even when exactly one provider is installed, and an unknown value throws
at construction. There is no default in either direction: a fallback would let a production deploy
quietly read an empty in-process map, or a test run quietly write to the real namespace.

```sh
# packages/env/.env.example — the project's one key list
KV_PROVIDER=memory   # kv-memory, for local development and tests
```

`pnpm env:setup` writes it into `apps/api/.env`, which is what `wrangler dev` reads.

`upstash` selects `kv-upstash`, which also needs its two secrets and a non-empty `KV_KEY_PREFIX`.

Swapping providers is the env var plus `saasaloy add kv-<provider>`. No call site changes.

## Setting up `kv-cloudflare`

`saasaloy add kv-cloudflare` writes four entries into `apps/api/wrangler.jsonc` and registers the provider. One of them may need a human afterwards.

**1. The namespace needs no id.** The patch writes the binding alone:

```jsonc
// apps/api/wrangler.jsonc
"kv_namespaces": [{ "binding": "KV" }]
```

Local dev keys the miniflare store by the binding, so it runs with no account. On the first `pnpm deploy:production`, wrangler creates a namespace titled `<worker name>-kv` (for example `api-kv`) and binds it. Every later deploy reuses the namespace the deployed Worker already holds. An interactive deploy offers to write the id back into `wrangler.jsonc`; keep it or discard it, both work. A namespace you created by hand works too: put its `id` on the binding.

One case creates a second namespace: deleting the Worker and deploying again. The new Worker holds no binding to inherit, so wrangler tries to create `api-kv` again and Cloudflare refuses the duplicate title. Put the old namespace's `id` (from `wrangler kv namespace list`) on the binding before you redeploy.

A project made before this change carries `"id": "<replace-me>"`. Delete that field, or replace it with the real id; wrangler sends any id it finds.

Leave `binding` as `KV` unless you pass a different name to `cloudflare({ binding })` in `packages/kv/src/index.ts`. The binding name is the credential; there is no API token and no secret for this provider.

**2. Check the `namespace_id` values on a busy account.** The three limiter entries ship as `"1001"`, `"1002"` and `"1003"`:

```jsonc
"ratelimits": [
  { "name": "RL_STRICT",  "namespace_id": "1001", "simple": { "limit": 10,   "period": 10 } },
  { "name": "RL_DEFAULT", "namespace_id": "1002", "simple": { "limit": 100,  "period": 60 } },
  { "name": "RL_LOOSE",   "namespace_id": "1003", "simple": { "limit": 1000, "period": 60 } }
]
```

Each `namespace_id` must be a unique positive integer **per Cloudflare account**. Cloudflare does not document what a collision does. If the account already runs limiters, change these three to numbers it does not use.

**3. Add a fourth policy in both places.** Write the `definePolicy` factory in `packages/kv/src/policies/ratelimit.ts` and add the call to the `policies` array in `packages/kv/src/index.ts`; the binding is what enforces it. Add both, and keep the name in step: policy `burst` needs binding `RL_BURST`.

```jsonc
{ "name": "RL_BURST", "namespace_id": "1004", "simple": { "limit": 5, "period": 10 } }
```

`period` is **10 or 60, nothing else**. The provider throws `not_supported` on any other value rather than letting `wrangler deploy` fail later.

**4. Know that the numbers can drift, and nothing checks them.** `wrangler.jsonc` holds the limits Cloudflare enforces. The `limit` and `periodSeconds` in `definePolicy` document the intent and drive the counting providers, and **editing them alone changes nothing on Cloudflare**. `saasaloy doctor` checks that every registered policy name has an `RL_<NAME>` binding; it never compares the numbers, because that would mean reading literal values out of a project's TypeScript.

**5. The limiter counts per location.** Cloudflare's Rate Limiting binding counts per colo, not globally, so a `limit` of 10 is 10 per colo and a distributed burst gets a multiple of it. Cloudflare calls the API "permissive, eventually consistent, and intentionally designed to not be used as an accurate accounting system". Use it to blunt abuse. Never meter subscription with it.

## Setting up `kv-upstash`

`saasaloy add kv-upstash` adds `@upstash/redis` to `packages/kv/package.json` and registers the provider. It writes nothing into `apps/api/wrangler.jsonc`, because an HTTP provider has no binding. Three things need a human.

**1. Create the database and copy its REST credentials.** Create a Redis database at <https://console.upstash.com>, open the REST API panel, and copy the URL and the **read-write** token. The read-only token cannot `SET`, `DEL`, or run the limiter's `EVAL`.

```sh
# packages/env/.env, then pnpm env:setup writes them into apps/api/.env
UPSTASH_REDIS_REST_URL=https://<name>-<id>.upstash.io
UPSTASH_REDIS_REST_TOKEN=<token>
```

Put the production values in `packages/env/.env.prod`, and `pnpm deploy:production` ships them as Worker secrets. The token is a secret. Never put it in `apps/api/wrangler.jsonc`; that file is committed.

**2. Set `KV_KEY_PREFIX`, which this provider requires.** One Redis database is one flat keyspace. Without a prefix, `list({})` scans every key in the database and hands back keys the project does not own, so the env gate refuses an empty or unset value while `KV_PROVIDER=upstash`: `pnpm env:setup` stops on it, and the api's `createEnv` throws `KV_KEY_PREFIX (kv-upstash): unset`. The provider also throws `provider_error` on a blank prefix, for a client built without the gate. `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` and `KV_KEY_PREFIX` carry `# @required-when KV_PROVIDER=upstash` in `packages/env/.env.example`, so all three may stay blank while `KV_PROVIDER` names another provider.

A project that added `kv-upstash` before saasaloy 0.8.0 can still have `# Blank on purpose: this key may stay empty.` above `KV_KEY_PREFIX` in `packages/env/.env.example`. `saasaloy update` re-renders that comment block, so it drops the line and writes `# @required-when KV_PROVIDER=upstash`. If the line stays, delete it: it wins over the directive, and `pnpm env:setup` then never checks the key.

```sh
# packages/env/.env (and packages/env/.env.prod for a deploy)
KV_PROVIDER=upstash
KV_KEY_PREFIX=app:
```

A `list` prefix is the one `client.key()` produced, so it already carries `KV_KEY_PREFIX`, the same as on the other providers. The provider keeps the `SCAN` glob inside `KV_KEY_PREFIX`: a shorter prefix, or none, scans the project's keys only, and a prefix outside it returns no keys without a request. It prepends `KV_KEY_PREFIX` to every limiter bucket, and escapes the glob characters, so a key holding a `*` or a `[` matches itself and nothing else.

**3. Know the value limit.** Upstash limits one request to 10 MB on the Free and Pay as you go plans, so the provider declares 10 MiB and the core refuses a larger value with `too_large` before a request leaves. The request escapes every quote in the value, so one just under the limit can still be refused by Upstash. That refusal is `too_large` too. On a plan with a larger max request size, register the provider yourself. This is the one entry of your own that goes before the generated rows, because the first provider with a name wins:

```ts
// packages/kv/src/index.ts
import { upstash } from "./providers/upstash";

providers: [upstash({ maxValueBytes: 20 * 1024 * 1024 }), ...kvProviders],
```

The limiter needs no setup. `consume` runs one Lua script holding `INCR`, `EXPIRE NX` and `PTTL`, atomically, against a bucket named `<KV_KEY_PREFIX>rl:<policy>:<key>`. It is a fixed window, the same shape `kv-memory` uses, and there is no 10-or-60 restriction on `periodSeconds` here — that rule is Cloudflare's binding alone.

## Limits worth knowing before you design around KV

Workers KV is **eventually consistent**: a write is visible at once in its own location and takes
up to 60 seconds elsewhere. One write per second to the same key, and concurrent writes to one key
overwrite each other. A key caps at 512 bytes and a value at 25 MiB. The Free plan allows 1,000
writes a day to distinct keys.

It is a cache and a config store, not a database. Anything that needs to be read back immediately
after a write, or counted exactly, belongs in `database` instead.

## Writing a provider

Follow `.agents/skills/create-provider/`. A provider is one file in `src/providers/` and one
`kv.providers` row. It implements `name`, `minTtlSeconds`, `get`, `set`, `delete` and `list`, and
optionally `maxValueBytes` and `consume`. It stores strings only — the core does the JSON encoding, the size cap, the
key checks and the TTL floor, so none of that is re-implemented per vendor.

Declare `maxValueBytes` when the store takes less than 25 MiB. The core then refuses a larger value before the call. Leave it out otherwise: it can lower the core's limit, never raise it.

Prove the provider with the contract suite. A project with testing on has `packages/kv/src/testing/contract.ts`, which holds the cases every provider passes. Call it from a test file beside your provider:

```ts
// packages/kv/src/providers/mine.contract.test.ts
import { kvContract } from "../testing/contract";
import { mine } from "./mine";

kvContract("mine", () => mine());
```

The third argument is optional. `env` returns the env the provider reads, such as a fake binding. `advance` moves a fake clock, so the TTL cases do not wait. `failures` takes recorded vendor failures (the `Error` a client throws, or a status and body for a provider on `fetch`) and the code each one maps to, so the error mapping is tested with no account and no network. With testing off, run `saasaloy testing tests-after` to get the file.

Map every vendor failure onto a `KvError` code, keep the raw code in `providerCode`, and set
`retryable` honestly. A caller's `catch` must only ever see one shape.

## Removal

Remove the dependents first. `kv-cloudflare`, `kv-memory` and `kv-upstash` depend on `kv`, and so do `ratelimit` and `feature-flags`. `remove kv` refuses while any of them is installed. `--force` overrides the refusal, and it leaves the dependents broken.

`saasaloy remove kv-<provider>` deletes the provider file, and the render without the module drops its row from `providers.generated.ts`. A provider that needs a Workers binding also reverses its descriptor patches. `kv-upstash` deletes its `env.ts` too, and it does not delete the Upstash database or its keys. Delete the database in the Upstash console and revoke `UPSTASH_REDIS_REST_TOKEN`.

`saasaloy remove kv` then deletes the `packages/kv` workspace (`index.ts`, `define.ts`, `provider.ts`, `keys.ts`, `cached.ts`, `env-preset.ts`) and drops the `api.envPresets` row that adds the kv preset to `apps/api/src/env.generated.ts`. The same run takes the `@repo/kv` line out of `apps/api/package.json`, because the render without the module has no such line. Run `pnpm install` afterwards. A file you edited by hand since `add` stays on disk, untracked, with one line in the report. `remove` does not edit `packages/env/.env`, so delete the `KV_PROVIDER`, `KV_KEY_PREFIX` and any provider secret lines by hand.

Every route that imports `@repo/kv` stops compiling, and every rate limit policy goes with `define.ts`. The stored entries survive in the vendor namespace.

## Failure modes

- `KV_PROVIDER is not set.` thrown by `createKv(env)`. The key is required even with one provider installed. Set it in `packages/env/.env` and run `pnpm env:setup`.
- `KV_PROVIDER is "<x>", which is not registered.` Fix the value or `saasaloy add kv-<x>`.
- `KvError("invalid_ttl")` with `ttlSeconds <n> is below the "<provider>" provider's floor`. The core does not round up. Raise the TTL to the floor, or omit it.
- `KvError("not_supported")` with `Rate limit policy "<name>" is not registered.` Add the policy to the `policies` list in the kv `index.ts`.
- `KvError("not_supported")` with `The "<provider>" provider cannot count, so it has no rate limiting.` Install a provider that implements `consume`, such as `kv-cloudflare` or `kv-memory`, and point `KV_PROVIDER` at it.
- `KvError("provider_error")` with ``No `<binding>` KV binding on this Worker's env.`` from `kv-cloudflare`. Add the binding to `apps/api/wrangler.jsonc`.
- `KvError("provider_error")` with `KV_KEY_PREFIX is empty or unset, and kv-upstash requires it.` Set a prefix per project.
- `KvError("provider_error")` with ``No `UPSTASH_REDIS_REST_URL` on this Worker's env`` or the token. Set both keys. A wrong token returns `providerCode` `401` and `retryable: false`.

## Next

Run `saasaloy-ratelimit` to put a rate limit policy on a route.
