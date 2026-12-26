---
name: saasaloy-storage
description: Runbook for the storage capability — provider-agnostic object storage in packages/storage, with per-provider modules (storage-cloudflare, storage-memory). Use when uploading or downloading a file from a route, building an object key, issuing a signed upload or download link, choosing or switching STORAGE_PROVIDER, generating STORAGE_URL_SECRET, working on the proxy route, or writing a custom storage provider.
---

# storage — provider-agnostic object storage from `packages/storage`

`packages/storage` (`@repo/storage`) is the capability core: a key builder, a signed-link token, a proxy route, and a **provider registry**. It has **zero runtime dependencies** and knows nothing about R2, S3 or any other object store. Each provider ships as its own module, dropping one file into `src/providers/` and registering itself in the array in `src/index.ts`.

Callers import `@repo/storage`, call `createStorage(env)`, and never learn which provider is active.

## Set it up

1. `saasaloy add storage`, then a provider module.
2. Run `pnpm env:setup`. It puts a random `STORAGE_URL_SECRET` into `apps/api/.env` for local development and keeps that value on later runs. A value in `packages/env/.env` wins over it. Production needs its own value:

```sh
openssl rand -base64 32          # copy the value
pnpm wrangler secret put STORAGE_URL_SECRET
```

No default ships in the code, and nothing generates the production value. A signing key with a known default is a signing key an attacker holds, so the core throws on the first link it is asked to sign, and the message names the variable. The deploy check stops on a blank one.

3. Set `STORAGE_PROVIDER` to the provider you installed. It is required even when one provider is installed, and an unknown value throws at construction. There is no fallback in either direction: a production deploy must not quietly write nowhere, and a test run must not quietly write to a real bucket.

| Variable | What it does |
|---|---|
| `STORAGE_PROVIDER` | Names the installed provider that stores bytes. |
| `STORAGE_URL_SECRET` | HMAC key for the signed upload and download links. |
| `STORAGE_PROXY_URL` | Origin the proxy route answers on, for a caller on another origin. |

The comment above each key in `packages/env/.env.example` states when the key is required, and the `saasaloy-env` skill explains the marker lines.

The per-file upload cap is not an env var. It is `config.storage.maxUploadBytes`, 104857600 (100 MiB) by default, and you change it in `packages/config/src/project.ts`. Two deployments of one project accept the same files, so the value is checked in. Until #162 it was `STORAGE_MAX_UPLOAD_BYTES`; nothing reads that key now, and `saasaloy doctor` reports a `.env` that still sets it.

## Providers

| Module | `STORAGE_PROVIDER` | Stores bytes in | Presigns | Multipart | Needs |
|---|---|---|---|---|---|
| `storage-cloudflare` | `cloudflare` | Cloudflare R2, through the `BUCKET` binding | Yes, once the four R2 API values are set | Yes | An R2 bucket, and four API values for presigned links. |
| `storage-memory` | `memory` | A `Map` in the isolate | No — every link is a proxy link | Yes | Nothing. |

`storage-cloudflare` is the default. `storage-memory` exists so local development and tests need no Cloudflare account and no network. Its store dies with the isolate, so a `wrangler dev` reload empties it and two isolates do not share it. Never run it in production.

### Set up `storage-cloudflare`

`saasaloy add storage-cloudflare` writes the `r2_buckets` binding into `apps/api/wrangler.jsonc` as `{ "binding": "BUCKET", "bucket_name": "<project>-storage" }`, where `<project>` is the project name `saasaloy add` read from `saasaloy.json`. Keep `binding` as `BUCKET`; that is the name the provider reads.

You create no bucket by hand. On the first `pnpm deploy:production`, wrangler creates `<project>-storage` when the account has no bucket by that name, and every later deploy connects to the existing one. To use a bucket you already have, change `bucket_name` to its name before the first deploy.

The binding does every read and write and it needs no secret. It **cannot sign a URL**, which is what these four values buy:

```sh
# R2 → Manage API tokens → Create API token, Object Read & Write on this bucket
pnpm wrangler secret put R2_ACCOUNT_ID
pnpm wrangler secret put R2_ACCESS_KEY_ID
pnpm wrangler secret put R2_SECRET_ACCESS_KEY
pnpm wrangler secret put R2_BUCKET_NAME
```

With all four set, `createUploadUrl` returns a presigned R2 URL and the browser PUTs straight to R2: the bytes never touch the Worker, and nothing pays Worker CPU per megabyte. With **any one** of them missing, the provider signs nothing and the core returns a proxy link instead. The upload still works, it just streams through the Worker, where the Free plan caps a request body at 100 MB. `R2_BUCKET_NAME` must name the same bucket the `BUCKET` binding points at, or a signed link reads and writes a different bucket than the binding does.

### Develop with `storage-memory`

```sh
./saasaloy add storage storage-memory
echo 'STORAGE_PROVIDER=memory' >> packages/env/.env && pnpm env:setup
```

Uploads, downloads, listing and multipart all work with no account. Every link is a proxy link, so `STORAGE_URL_SECRET` still has to be set, and `pnpm env:setup` sets it.

## Upload from a route

```ts
import { buildKey, createStorage } from "@repo/storage";

const files = createStorage(c.env);
const key = buildKey({ tenantId, scope: "uploads", id: objectId, filename });
const target = await files.createUploadUrl(key, { contentType });
return c.json(target, 200);
```

The browser does the same `PUT target.url` whichever provider is active. `target.direct` says which path it took:

- `direct: true` — a presigned URL on the vendor. The bytes never touch the Worker.
- `direct: false` — the capability's own `PUT /storage/objects?token=…` route, which streams the body through the binding.

A provider returns `undefined` from `presignPut` when it cannot sign (no API credentials, or no signing at all), and the core falls back to the proxy with no code change at the caller. That is what lets `storage-memory` and an R2 bucket with no API token serve the same UI.

## Uploads through the Worker

A file that belongs to a record you already own (a payment receipt, a ticket attachment) can go up in the request body itself. The Worker reads it, so the api caps the size while the bytes arrive and names the file by its first bytes before anything is stored. Three functions from `@repo/storage` do the checks:

- `readLimited(body, maxBytes)` reads the body and returns `null` past the cap. It counts the bytes that arrive, so a chunked body with no `Content-Length` is capped too.
- `sniffType(bytes, allowed)` returns `{ type, extension }` from the file signature, or `null`. It knows JPEG, PNG, WebP, GIF and PDF. The browser's content type and the filename play no part, so an HTML page renamed `receipt.png` is refused.
- `ownsKey(key, { tenantId, scope, id }, { filename })` checks, on a later request, that a key the browser sends back sits under this caller's record. Pass `filename` to pin the name the route chose, for example `/^[a-f\d-]{36}\.(jpg|png|pdf)$/`.

A refusal returns `null` and the route picks the status. They throw only on a programmer error: a cap that is not a positive whole number, or key parts `buildKey` rejects.

The route, as `apps/api/src/routes/receipts.ts` with `auth` installed. Mount it with one `.route("/receipts", receipts)` link in `apps/api/src/index.ts`:

```ts
import { requireSession, withAuthScope } from "@repo/auth/server";
import type { AuthDbBindings } from "@repo/auth/server";
import { buildKey, createStorage, readLimited, sniffType } from "@repo/storage";
import type { StorageEnv } from "@repo/storage";
import { Hono } from "hono";

const MAX_BYTES = 5 * 1024 * 1024;

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

export const receipts = new Hono<{ Bindings: AuthDbBindings & StorageEnv }>()
  // The body is the file itself, not a form: `fetch(url, { method: "POST", body: file })`.
  .post("/:orderId", (c) =>
    withAuthScope(c, async () => {
      const session = await requireSession(c);

      const bytes = await readLimited(c.req.raw.body, MAX_BYTES);
      if (bytes === null) {
        return c.json(
          errorBody("too_large", "A receipt is at most 5 MB."),
          413
        );
      }
      const sniffed = sniffType(bytes, [
        "image/jpeg",
        "image/png",
        "application/pdf",
      ]);
      if (sniffed === null) {
        return c.json(
          errorBody("unsupported_type", "A receipt is a JPG, PNG or PDF file."),
          415
        );
      }

      const key = buildKey({
        tenantId: session.user.id,
        scope: "receipts",
        id: c.req.param("orderId"),
        filename: `${crypto.randomUUID()}.${sniffed.extension}`,
      });
      await createStorage(c.env).put(key, bytes, { contentType: sniffed.type });
      return c.json({ key }, 201);
    })
  );
```

When a form saves the key later (upload the receipt first, submit the payment second), check it before you store it:

```ts
if (!ownsKey(input.receiptKey, { tenantId: session.user.id, scope: "receipts", id: orderId })) {
  return c.json(errorBody("forbidden", "This receipt does not belong to this order."), 403);
}
```

Staff read the file through a signed link, never through a public URL: `createStorage(c.env).createDownloadUrl(key)` returns a target whose `url` works for an hour.

**In the browser**, render `FileDrop` from `@repo/ui/components/file-drop`, which this module writes into `packages/ui`. It is a drop zone for one file, or with `multiple` and `maxFiles` a list with an "add more" bar. It checks type, size and count as files are picked, holds no copy (every string is a `labels` prop), and does no IO: it hands `File` objects to the app, and the app sends each one as the request body. Pass `progress` while a file uploads. Its checks are a courtesy to the person picking the file; the route above is the check that counts.

**When to use `file-uploads` instead.** `readLimited` holds the whole file in Worker memory, and a Worker has 128 MB. Keep this path for files up to about 10 MB. For anything larger, for a list of every file a tenant uploaded, or for a sweep that removes abandoned uploads, add the `file-uploads` module: the browser PUTs straight to the bucket and its `complete` step checks what arrived.

## Keys are built, never written

```ts
buildKey({ tenantId: "t1", scope: "uploads", id: "01H…", filename: "отчёт.csv" });
// "t/t1/uploads/01H…/_.csv"
```

A caller passes parts, so no route can write outside its tenant prefix. `tenantId`, `scope` and `id` are rejected when they carry a separator or `..`; the filename is sanitized instead, because a user picked it. Every client method runs `assertValidKey` first, so a key from anywhere else raises `StorageError` with code `invalid_key`.

`buildKey` puts a per-object id in the path, so a soft-deleted record never blocks a re-upload of the same filename.

## Links are bearer credentials

An upload link lives 5 minutes, a download link 1 hour, and any `expiresIn` is capped at 24 hours. Whoever holds the link can do what it says, with no session check — a forwarded download link works for the person you forwarded it to. Keep that in mind before you put one in an email.

The asymmetry that cannot be removed: a proxy token could be revoked by rotating `STORAGE_URL_SECRET`, but a presigned vendor URL cannot be revoked before it expires. The 24-hour cap is the only control on that path.

## Size caps

`createUploadUrl` writes `maxBytes` into the proxy token and the route refuses a larger `content-length`. **A presigned PUT carries no cap** — S3 query signing has nothing to enforce one with — so a hostile client can write one oversize object per issued link. The feature that owns the object record (`file-uploads`) heads the real object at `complete` and deletes it when it disagrees with the row. That is the window, and it is the reason `complete` exists.

v1 caps a file, not a tenant. An authenticated tenant can accumulate objects without limit; the per-tenant quota is a follow-up issue with `usage-metering`.

## Errors

Every call throws one type, `StorageError`, with one of six codes: `not_found`, `invalid_key`, `too_large`, `rate_limited`, `not_supported`, `provider_error`. A provider maps its vendor code onto one of these and keeps the raw one in `providerCode`. `not_supported` is what an optional method (presigning, multipart) throws on a provider that lacks it, so a caller branches on a code rather than on a missing function.

The package never retries. A retry loop inside a request handler holds the Worker's response open. `retryable` is the hook for a caller, or a queue consumer, to decide.

Selecting the provider happens earlier, in `createStorage(env)`, and a bad `STORAGE_PROVIDER` or a missing `STORAGE_URL_SECRET` throws a plain `Error` there. Those are deploy-time misconfigurations, not failed object operations.

## Write a provider

Follow `.agents/skills/create-provider/`. A provider is one file in `src/providers/` plus a `storage.providers` row, which the CLI writes into `src/providers.generated.ts` for the array in `src/index.ts` to spread. Implement `put`, `get`, `head`, `delete` and `list`; add presigning and multipart only if the vendor has them. Read what you need from the `env` you are handed, and never from `process.env`.

If a new provider would need more than one file and a registration patch, the contract is wrong. Fix the contract.

## Known gaps

- There is no `saasaloy migrate storage`. Swapping providers copies bytes by hand, and no migration is promised (ADR 0037).

### Prove it with the contract suite

A project with testing on has `packages/storage/src/testing/contract.ts`, the cases every `storage` provider passes. Call it from a test file beside your provider:

```ts
// packages/storage/src/providers/mine.contract.test.ts
import { storageContract } from "../testing/contract";
import { mine } from "./mine";

storageContract("mine", () => mine());
```

The third argument is optional. `env` returns the env your provider reads, `signingEnv` the keys it signs links with, and `failures` recorded vendor failures. `openBindings` from `@repo/workers-testing` gives a real local bucket: `cloudflare.contract.test.ts` shows it. With testing off, run `saasaloy testing tests-after` to get the file.

## Removal

Remove the dependents first. `storage-cloudflare` and `storage-memory` depend on `storage`, and so does `file-uploads`. `remove storage` refuses while any of them is installed. `--force` overrides the refusal, and it leaves the dependents broken.

`saasaloy remove storage-<provider>` deletes the provider file, the render without the module drops its row from `providers.generated.ts`, and `remove` reverses any binding patches it carries. The R2 bucket and every object in it survive. Copy or delete them by hand.

`saasaloy remove storage` then deletes `apps/api/src/routes/storage.ts` and the `packages/storage` workspace (`index.ts`, `define.ts`, `provider.ts`, `keys.ts`, `token.ts`, `env-preset.ts`). It drops the `api.routes` row that mounts `/storage` from `apps/api/src/routes.generated.ts` and the `api.envPresets` row that adds the storage preset to `apps/api/src/env.generated.ts`. The same run takes the `@repo/storage` line out of `apps/api/package.json`, because the render without the module has no such line. Run `pnpm install` afterwards. A file you edited by hand since `add` stays on disk, untracked, with one line in the report. `remove` does not edit `packages/env/.env`, so delete the `STORAGE_PROVIDER`, `STORAGE_URL_SECRET` and `STORAGE_PROXY_URL` lines by hand. `remove` deletes `packages/config/src/sections/storage.ts` and takes its row out of `packages/config/src/sections.generated.ts`; an override of `storage` left in `packages/config/src/project.ts` then fails `typecheck`, so delete it too.

Every route that imports `@repo/storage` stops compiling. Every upload or download link already issued stops working, because the `/storage` proxy route is gone.

## Failure modes

- `STORAGE_PROVIDER is not set.` thrown by `createStorage(env)`. The key is required even with one provider installed. Set it in `packages/env/.env` and run `pnpm env:setup`.
- `STORAGE_PROVIDER is "<x>", which is not registered.` Fix the value or `saasaloy add storage-<x>`.
- `STORAGE_URL_SECRET is not set, so storage cannot sign or verify an upload link.` Run `pnpm env:setup` for local work, and set it with `wrangler secret put STORAGE_URL_SECRET` in production.
- `StorageError("provider_error")` with ``No `<binding>` R2 binding on this Worker's env.`` from `storage-cloudflare`. Add an `r2_buckets` entry to `apps/api/wrangler.jsonc` and create the bucket.
- `StorageError("provider_error")` with `<provider>: <operation> failed`. The provider threw a raw error, and the core wrapped it with `retryable: false`. Read `cause`.
- Any other `StorageError`. Branch on `code` (`not_found`, `invalid_key`, `too_large`, `rate_limited`, `not_supported`, `provider_error`). Retry only when `retryable` is true.

## Next

Run `saasaloy-file-uploads` to give users an upload screen on top of this store.
