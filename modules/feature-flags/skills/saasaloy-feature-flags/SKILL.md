---
name: saasaloy-feature-flags
description: Runbook for the feature-flags module — typed flags with per-tenant overrides and percentage rollouts, resolved through an isolate cache over a published kv document with the database as the source of truth, plus maintenance mode and per-integration kill switches. Use when adding a flag key, toggling a flag, rolling one out to a share of users, overriding a flag for one tenant, closing the site for maintenance, switching off payments or AI or email, or working out why a toggle has not taken effect yet.
---

# feature-flags — typed flags, rollouts, maintenance mode and kill switches

`feature-flags` ships one package and eight files:

| File | What it holds |
|---|---|
| `packages/feature-flags/` | the registry, the resolver, the isolate cache and the bucketing |
| `apps/api/src/routes/feature-flags.ts` | the admin API at `/admin/flags`; every route lists `adminGate` before `validateValue`, and every write runs through `adminWrite` |
| `apps/api/src/audit/feature-flags.ts` | the three audit actions of those writes |
| `apps/api/src/lib/flags.ts` | `flagsFor(c)`, the database source, and `sessionIsAdmin` |
| `apps/api/src/middleware/maintenance.ts` | the 503 page middleware |
| `packages/db/src/schema/feature-flags.ts` | `feature_flags` and `feature_flag_overrides` |
| `packages/db/src/repositories/feature-flags.ts` | every query those tables need |
| `packages/validators/src/feature-flags.ts` | the write body schema, shared by the route and `hc` |
| `packages/ui/src/blocks/admin/feature-flags.tsx` + `apps/admin/src/routes/flags.tsx` | the Flags screen |

## Where a value comes from

The database is the source of truth. `kv` is a **published read cache**, and the isolate cache in front of it is a plain `Map`.

A read walks three levels, cheapest first:

1. the isolate's `Map`, for `config["feature-flags"].isolateTtlSeconds` seconds (default 10),
2. the published kv document for the scope — `flags:v1:global`, or `flags:v1:t:<tenantId>`,
3. the database, which also publishes the missing document.

A *value* then resolves in this order: the tenant override, the global row, the code default.

**A reader never writes on a hit.** The only write a read can do is publishing a document that was missing entirely, which happens once per scope per location (a colo reading inside the up-to-60-second window after a publish republishes the same content), not once per colo per request. Write-back on every read would scale KV writes with traffic, and the free plan allows 1,000 writes a day. Published this way, KV writes equal toggles.

## Reading a flag

```ts
import { flagsFor } from "../lib/flags";

export const checkout = new Hono().post("/", async (c) => {
  const flags = flagsFor(c);

  if (await flags.flag("subscription.new-checkout", { subjectId: user.id, tenantId: org.id })) {
    return newCheckout(c);
  }
  return oldCheckout(c);
});
```

`subjectId` and `tenantId` are both optional and both passed in by you. A missing `tenantId` resolves the global value, which is right for a single-tenant project. A missing `subjectId` makes a percentage flag resolve **false** — there is nothing to bucket, and guessing would make a retry of the same request answer differently.

## Adding a flag

Two steps, and the first one needs a deploy:

```ts
// packages/feature-flags/src/flags/app.ts — your file, beside the module's system.ts
import { defineFlag } from "../define";

export function newCheckout() {
  return defineFlag({
    key: "subscription.new-checkout",
    type: "percentage",
    default: false,
    description: "Route checkout through the new provider.",
  });
}
```

```ts
// packages/feature-flags/src/index.ts
export const flags = defineFlags({
  flags: [maintenanceFlag(), killPayments(), killAi(), killEmail(), newCheckout()],
});
```

`flag()`'s key set is inferred from that array, so a call with an unregistered key fails `pnpm typecheck` rather than resolving to a default at runtime. That is the trade: **a new key needs a deploy, a new value does not.**

Put your own flags in your own file. `src/flags/system.ts` belongs to the module and `saasaloy update` may rewrite it.

## The 70 seconds

A toggle in the admin app reaches every location in **about 70 seconds**, and the two numbers that add up to it are:

| Layer | Delay | Why |
|---|---|---|
| Workers KV propagation | up to ~60 s | KV is eventually consistent between locations |
| the isolate `Map` | up to `config["feature-flags"].isolateTtlSeconds`, default 10 s | expiry with no invalidation — nothing can reach into another colo's isolate |

The isolate that served the toggle drops its own copy immediately, so *you* see the change on your next request. Everyone else waits.

Raise `isolateTtlSeconds` in `packages/config/src/project.ts` to spend fewer KV reads and wait longer; set it to `0` to skip that layer and pay a KV read per request. At the default a warm isolate costs about 8,640 reads a day, well inside the free plan's 100,000. The value is checked in, not an env var, so every deployment of the project uses the same one.

**The published document has no TTL.** The admin routes republish on every change, so there is nothing an expiry would fix.

## The admin screen reads the database, never the cache

`GET /admin/flags` queries the tables directly. That is deliberate: the published document is up to a minute behind, and showing an operator a stale copy of the switch they just moved is the failure the split exists to prevent. The cost is the other way round — the screen can be *ahead* of what a live request sees, for about a minute after a toggle.

Every write route writes the row, then republishes. The republish is queued with `afterCommit`, so it runs only after the row commits, and a kv document never shows a value whose write rolled back. It runs on `waitUntil`, so the write answers `{ ok: true }` without waiting for kv, and a failed publish is logged at `error` rather than failing the write. A tenant write republishes the global document too, so the two documents a tenant request reads were built from the same database state.

## Admin routes and their audit rows

The module's `api.routes` row mounts `apps/api/src/routes/feature-flags.ts` at `/admin/flags`, so the admin app calls it as `api.admin.flags`. It sits under `/admin/` so the `admin` module's gate test and audit coverage test see every route.

A project that took the move to `/admin/flags` with a CLI before 0.10.0 may still hold the old `.route("/flags", featureFlags)` link, because the old engine never took out a patch the new revision dropped. The update note `feature-flags/0001-admin-flags-mount` tells you to delete that line. Until you do, both paths serve the same handlers, and the gate and coverage tests cannot see the `/flags` copy.

| Route | Audit action | Label |
| --- | --- | --- |
| `GET /admin/flags` | none, a read | |
| `GET /admin/flags/:key` | none, a read | |
| `PUT /admin/flags/:key` | `flag.value.set` | the flag key |
| `PUT /admin/flags/:key/tenants/:tenantId` | `flag.tenant.set` | `<key> · tenant <tenantId>` |
| `DELETE /admin/flags/:key/tenants/:tenantId` | `flag.tenant.clear` | `<key> · tenant <tenantId>` |

Each write runs through `adminWrite` from `apps/api/src/lib/admin-write.ts`. The area is `flags`, the target type is `flag`, and the target id is the flag key, so a filter by target finds the global value and every tenant override of one flag. A row records `before` and `after` for `enabled` and `percentage`. A first write has no `before`. Clearing an override that does not exist changes nothing and writes no row. The actions live in `apps/api/src/audit/feature-flags.ts`, which this module's `audit.actions` row registers in `apps/api/src/lib/audit-actions.generated.ts`. A new write route here needs an entry there, or the audit coverage test fails.

## Percentage rollouts

Bucketing is FNV-1a 32-bit over `"<flagKey>:<subjectId>"`, modulo 100. It is synchronous, has no dependencies, and is stable: one subject gets the same answer on every request, in every colo, for as long as the share does not move.

The flag key is in the hash, not just the subject. Two flags at 10% therefore reach different tenths of the audience — bucketing on the subject alone would make the second rollout a subset of the first, and the second experiment would measure the first.

Web Crypto was rejected for this. `crypto.subtle.digest` is async, so every `flag()` call would await a digest even for a boolean flag that never buckets.

Raising a share keeps everyone who was already in it: a subject's bucket does not move, so 10% → 20% adds subjects and removes none. **Lowering it removes people who had the feature.**

## Maintenance mode

`system.maintenance` is an ordinary boolean flag. The middleware is not patched in anywhere, because which paths stay reachable is your decision:

```ts
// apps/api/src/index.ts
import { maintenance } from "./middleware/maintenance";
import { flagsFor, sessionIsAdmin } from "./lib/flags";

app.use(
  maintenance({
    flags: flagsFor,
    isAdmin: sessionIsAdmin,
    bypassPaths: ["/health", "/auth", "/admin/auth", "/admin/flags"],
  })
);
```

Three ways past the page, checked in this order: the path is on the bypass list, the flag is off, or the caller is an admin. The path check runs first because it costs no flag read. `sessionIsAdmin` reads the admin session through `getAdminSession`, whatever `x-auth-audience` says, and passes any role in `ADMIN_ROLES` (`admin` and `superadmin`). A client session never counts, even one that belongs to a superadmin.

Put `/health` on the bypass list. A load balancer that gets a 503 may pull the Worker out of rotation. Put `/admin/auth` there too, or an admin cannot sign in on the admin app to turn maintenance back off, and `/admin/flags`, or they cannot reach the switch once signed in. `/auth` is the client sign-in; leave it on the list only if clients may sign in while the site is closed. A prefix matches whole segments, so `/auth` does not cover `/admin/auth`.

If the flag cannot be resolved at all, the request goes through. A store outage should not take an api down on the assumption that somebody meant to close it.

## Kill switches

`kill.<integration>` keys drive `assertEnabled`:

```ts
import { KillSwitchError } from "@repo/feature-flags";
import { flagsFor } from "../lib/flags";

await flagsFor(c).assertEnabled("payments"); // throws KillSwitchError while kill.payments is off
```

Three ship: `kill.payments`, `kill.ai`, `kill.email`. All three **default to on**, because a kill switch is off-by-exception and a flag store that has never been published must not stop a project charging its customers. `system.maintenance` defaults off for the same reason read the other way.

`assertEnabled` takes the name without the prefix, and the name is typed: `assertEnabled("paymnets")` fails `pnpm typecheck`.

## Settings

The module adds the `feature-flags` config section. Override a leaf in `packages/config/src/project.ts`:

| Leaf | Default | What it does |
|---|---|---|
| `config["feature-flags"].isolateTtlSeconds` | `10` | Seconds an isolate serves its cached document. `0` disables the layer. |

Until #162 this was the `FLAGS_ISOLATE_TTL_SECONDS` env var. Nothing reads that key now, and `saasaloy doctor` reports a `.env` that still sets it.

The kv settings apply too: `KV_PROVIDER` selects the store and `KV_KEY_PREFIX` prefixes the document keys. Two environments sharing one namespace need different prefixes, or they share their flags.

## Troubleshooting

| Symptom | Cause |
|---|---|
| A toggle has not taken effect after 20 seconds | Normal. Wait ~70 s. Check again from a different location before you go looking for a bug. |
| Every flag reads as its code default | The document has never been published and the database has no rows. That is the correct state for a fresh install — toggle something. |
| A percentage flag is off for everyone | No `subjectId` is being passed. There is nothing to bucket, so it resolves false. |
| A tenant sees the global value | No override row exists for that tenant, or `tenantId` is not being passed to `flag()`. |
| `Flag "x.y" is not registered` | The key is not in the `flags` array in `packages/feature-flags/src/index.ts`. A new key needs a deploy. |
| The admin screen shows a value a live route does not | Expected for about a minute after a toggle. The screen reads the database; the route reads the published document. |

## Upgrading from singular table names

This module used to name its tables `feature_flag` and `feature_flag_override`. It now names them `feature_flags` and `feature_flag_overrides`. A project that installed the old names upgrades them with one migration:

1. Run `saasaloy update` to take the new schema file.
2. Run `pnpm --filter @repo/db db:generate`.
3. drizzle-kit asks, for each new table, whether it is created or renamed from an existing table. Pick the rename from the old name: `feature_flag` → `feature_flags`, and `feature_flag_override` → `feature_flag_overrides`.
4. Read the generated SQL before you apply it. It must rename the tables and the `feature_flag_override_key_tenant_idx` index (`ALTER TABLE ... RENAME TO ...`), and contain no `DROP TABLE` or `CREATE TABLE` for a table that holds data.
5. If it drops a table, delete that migration file and run `pnpm --filter @repo/db db:generate` again.
6. Apply the migration with your driver's command, then open the admin Flags screen to confirm that it lists your flags.

## What `remove` leaves behind

The `feature_flags` and `feature_flag_overrides` tables survive removal — run `db:generate` and read the drop migration before applying it. The published documents survive too: they have no TTL, so `flags:v1:global` and every `flags:v1:t:<tenantId>` stay in the namespace until `wrangler kv key delete` removes them.

If you wired `maintenance()` into `apps/api/src/index.ts` by hand, remove that line yourself. `saasaloy remove` does not undo an edit you made.

## Wire-up

`add feature-flags` writes the block and the screen that renders it, so no page needs a manual import. The block lands at `packages/ui/src/blocks/admin/feature-flags.tsx`, the route at `apps/admin/src/routes/flags.tsx`, and an `admin.settings` row adds Flags to the admin's Settings pages (`SETTINGS`) through `apps/admin/src/components/settings.generated.ts`. Flags is a settings page at its own path, `/flags`, with no sidebar row; the `saasaloy-admin` skill describes Settings.

1. Run `pnpm db:generate` and apply the migration with your driver's command, so the two flag tables exist.
2. Run `pnpm dev`, sign in to `admin` as an admin, and open `/flags`. The router plugin regenerates `routeTree.gen.ts` on the first start.
3. When the screen is missing from Settings, check that `SETTINGS` in `apps/admin/src/components/settings.ts` still spreads `adminSettings`. A hand edit to `settings.ts` can drop it.

## Next

Run `saasaloy-admin` to change the Flags screen or add a staff screen beside it.
