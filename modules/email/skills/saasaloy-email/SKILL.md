---
name: saasaloy-email
description: Runbook for the email capability — a provider-agnostic sender in packages/email with per-provider modules (email-cloudflare, email-plunk, email-reloop, email-resend, email-ses, email-console). Use when sending mail from a route, authoring or changing a template, onboarding a domain to Cloudflare Email Sending, sending through Plunk, Reloop, Resend or Amazon SES, choosing or switching EMAIL_PROVIDER, writing a custom provider, or wiring email into waitlist/auth signup flows.
---

# email — provider-agnostic sending from `packages/email`

`packages/email` (`@repo/email`) is the capability core: a template convention, an escaping
`html` helper, and a **provider registry**. It has **zero runtime dependencies** and knows nothing
about any particular email service. Each provider ships as its own module — `email-cloudflare`
(Cloudflare Email Sending, via a Worker binding), `email-plunk` (Plunk, over HTTP), `email-reloop` (Reloop, over HTTP), `email-resend` (Resend, over HTTP),
`email-ses` (Amazon SES, over signed HTTP) and `email-console` (dev) — dropping one file into `src/providers/` and registering itself in the array
in `src/index.ts`.

Callers import `@repo/email`, call `createEmail(env)`, and never learn which provider is active.

> **`email-console` is dev-only, unlike the identically-named `logger-console`.** The two share a
> naming pattern and mean opposite things: logging a message *instead of sending it* is a
> substitute you must never deploy (it puts the rendered body, including one-time links, in your
> log retention), whereas `logger-console` writes to the Workers Logs pipeline and is the
> production default. Set `EMAIL_PROVIDER=console` in dev and tests only.

## Send from a route

```ts
// apps/api/src/routes/widgets.ts
import { Hono } from "hono";
import { createEmail } from "@repo/email";
import { welcome } from "@repo/email/templates/welcome";

const widgets = new Hono();

widgets.post("/", async (c) => {
  const mail = createEmail(c.env);
  await mail.send({
    to: "person@example.com",
    ...welcome({ name: "Ada", appName: "Acme", ctaUrl: "https://app.acme.com" }),
  });
  return c.json({ ok: true });
});

export default widgets;
```

The import is `@repo/email` — the real package name — not `@email/...`. `@email` is only the
**file-placement alias** `saasaloy.json` uses to resolve a module's `files[].target` when copying
files onto disk; it is not a TypeScript or Vite import alias.

`createEmail(env)` takes the **whole env**, not one binding, because which key the active provider
reads (`EMAIL` binding? an API key?) is precisely what a route isn't supposed to know. It throws
immediately when `EMAIL_PROVIDER` is unset or names a provider that isn't installed, with the
registered names in the message.

### Awaiting vs. `waitUntil` — decide per message

The package **never retries**, deliberately: a retry loop inside a request handler holds the
Worker's response open. Choose how a failure should behave instead.

Both branches below sit inside a route handler like the one above, so `c` is the Hono context.

```ts
import { EmailError } from "@repo/email"; // alongside `createEmail` — needed by the catch below

const mail = createEmail(c.env);

// Non-critical (welcome mail): don't make the user's request wait on it, and don't let a
// mail outage fail an operation that already succeeded.
c.executionCtx.waitUntil(
  mail.send({ to: user.email, ...welcome(props) }).catch((error) => console.error("email failed", error)),
);

// Critical (password reset, verification): the caller must know it didn't arrive.
try {
  await mail.send({ to: user.email, ...resetPassword(props) });
} catch (error) {
  if (error instanceof EmailError && error.retryable) return c.json({ error: "try_again" }, 503);
  throw error;
}
```

Both shapes stay correct if a `queue` capability lands later — that's where a real retry belongs,
and `EmailError.retryable` is the flag it will read.

### Retry without a second delivery: `idempotencyKey`

A send can time out after the vendor accepted it. Pass `idempotencyKey` when a caller may send the same message again, such as a queue job:

```ts
await mail.send({ to: order.email, ...shipped(order), idempotencyKey: `order-${order.id}-shipped` });
```

What the key does depends on the provider (ADR 0083, vendor docs read 2026-12-26):

| Provider | A repeated key | Key format | Window |
|---|---|---|---|
| `resend` | Sends nothing and returns the first `messageId` ([docs](https://resend.com/docs/dashboard/emails/idempotency-keys)) | 1 to 256 characters | 24 hours |
| `reloop` | Sends nothing and returns the first `messageId` ([docs](https://reloop.sh/docs/api/idempotency)) | up to 500 characters | as long as the email log exists |
| `plunk` | Sends nothing and **throws**: `provider_error`, not retryable, `providerCode: "IDEMPOTENCY_KEY_REUSED"` ([docs](https://docs.useplunk.com/idempotency)) | 1 to 255 printable ASCII characters | 24 hours, unless a self-hosted Plunk sets another |
| `cloudflare`, `ses`, `console` | **Ignored. The message goes out again.** | any | none |

- **Make the key from the event**, one key per message. Send the same content with the same key: Resend and Reloop refuse a changed body as `invalid_message`, and Plunk drops it without a comparison.
- **Stay within 255 printable ASCII characters**, so the key works under every provider. A provider refuses a key outside its vendor's format as `invalid_message`, before the request.
- **Never put a one-time code, a link token or an address in the key.** A key can appear in logs.
- **No key means no protection.** The package never makes one, because a key the caller does not hold cannot be repeated.
- **`retryable: true` does not mean that a retry is free of duplicates.** It means that a second send can succeed. Only a caller key under `resend`, `reloop` or `plunk` stops the second delivery.
- **Under `plunk`, read the 409 text.** `the first request answered HTTP 200` means that Plunk took the first message. `HTTP 500` means that Plunk cannot say, and it keeps the key: send with a new key only if a duplicate is acceptable. A first request that still runs is `retryable: true`.

## Env checklist (`add email` prints this)

| Var | What | Required |
|---|---|---|
| `EMAIL_PROVIDER` | Which registered provider sends: `cloudflare`, `plunk`, `reloop`, `resend`, `console`, … | **Always**, even with one provider installed |
| `EMAIL_FROM` | Default sender (`hello@x.com`), on a domain that provider may send from | While `EMAIL_PROVIDER` is not `console`. The env check skips it under `console`, which falls back to `dev@localhost` |
| `PLUNK_API_KEY` | Plunk secret key (`email-plunk` only) | While `EMAIL_PROVIDER=plunk`. It may stay blank under any other provider |
| `RESEND_API_KEY` | Resend API key (`email-resend` only) | While `EMAIL_PROVIDER=resend`. It may stay blank under any other provider |
| `RELOOP_API_KEY` | Reloop API key (`email-reloop` only) | While `EMAIL_PROVIDER=reloop`. It may stay blank under any other provider |
| `SES_REGION`, `SES_ACCESS_KEY_ID`, `SES_SECRET_ACCESS_KEY` | AWS region and IAM access key (`email-ses` only) | While `EMAIL_PROVIDER=ses`. They may stay blank under any other provider |

`EMAIL_PROVIDER` has **no default** on purpose. A default would mean a production deploy can
silently stop sending, or a test run can silently start — both are worse than a startup error that
names the providers you actually have.

`EMAIL_FROM` and each provider's vendor key, such as `PLUNK_API_KEY`, are conditional keys. `packages/env/.env.example` writes `# @required-when EMAIL_PROVIDER!=console` above `EMAIL_FROM` and `# @required-when EMAIL_PROVIDER=plunk` above `PLUNK_API_KEY` (`EMAIL_PROVIDER=resend` above `RESEND_API_KEY`, and `EMAIL_PROVIDER=ses` above each of the three `SES_*` keys of `email-ses`). `pnpm env:setup`, the deploy check and `createEnv` require each key only while its condition holds. A project with `email-plunk` installed can develop on `console` with both keys blank, and the checks name the keys as soon as `EMAIL_PROVIDER` is `plunk`.

## Templates: `(props) => { subject, html, text? }`

A template is a plain function in `src/templates/`. There is no registry and no discovery step —
import the one you want. `src/templates/welcome.ts` is the worked example; copy it to start a new
one.

```ts
import { html, layout } from "../render";
import type { EmailTemplate } from "../provider";

export interface ResetProps { name: string; resetUrl: string }

export const resetPassword: EmailTemplate<ResetProps> = ({ name, resetUrl }) => ({
  subject: "Reset your password",
  html: layout({
    title: "Reset your password",
    content: html`
      <p>Hi ${name}, use the link below within the hour.</p>
      <p><a href="${resetUrl}">Choose a new password</a></p>
    `,
  }),
});
```

- **`html` escapes every interpolation.** A name, a subject, anything a user typed can't inject
  markup. Nested `html` fragments and arrays of them compose as-is; `null`/`undefined`/`false`
  render as nothing, so `${isTrial && html`<p>…</p>`}` works. Use `raw()` only for markup you
  built yourself. Escaping covers unquoted attribute positions too (spaces, `=` and backticks
  become entities), but it stops *markup*, not *meaning* — a `javascript:` URL contains nothing
  to escape, so run any caller-supplied `href` through `safeUrl` and validate `style` values
  yourself.
- **`layout({ title, content, footer?, preheader? })`** wraps a fragment in a complete document
  with inline styles. Email clients strip `<style>` blocks and ignore most of CSS — keep styling
  inline and the structure a single column.
- **`text` is optional and auto-derived** from the HTML (`deriveText`), so every message goes out
  multipart without any template being written twice. Links keep their destination
  (`<a href="x">y</a>` → `y (x)`). Supply `text` by hand when the derived version reads badly; an
  explicit one always wins.

### The JSX idiom, opt in with `email-react`

The tagged template above is what `email` ships, and it stays the default: zero runtime
dependencies, nothing to install, nothing added to the Worker bundle. For an email with real layout
— columns, buttons, a header and footer that have to survive Outlook — `saasaloy add email-react`
adds a second idiom alongside it, scaffolding `packages/email-react` with
[React Email](https://react.email) as the render engine plus a preview server. Both idioms produce
the same `{ subject, html, text }` object, so providers see no difference and a project mixes them
per template.

One thing changes at the call site. `@react-email/render` renders asynchronously under `workerd`,
so a JSX template returns a **promise** rather than the core's synchronous `EmailTemplate<Props>`:

```ts
await mail.send({ to: user.email, ...(await welcome({ name, appName, ctaUrl })) });
```

The core contract, `deriveText()` and every provider are untouched by that module — see
[ADR 0036](../../../../docs/adr/0036-adr-react-email-is-an-opt-in-render-engine-2026-09-03.md). The
full runbook (the `defineReactTemplate` helper, the preview-wrapper convention, when to pick which
idiom) is the **`saasaloy-email-react`** skill, which that module installs.

## Providers

| Module | Provider name | Needs | Adds |
|---|---|---|---|
| `email-cloudflare` | `cloudflare` | Workers **paid plan** + a domain onboarded in the dashboard | `send_email` binding in `apps/api/wrangler.jsonc` |
| `email-plunk` | `plunk` | a [Plunk](https://www.useplunk.com) account and its `sk_` secret key | `PLUNK_API_KEY`, optional `PLUNK_API_URL` |
| `email-resend` | `resend` | a [Resend](https://resend.com) account, a verified domain and an `re_` API key | `RESEND_API_KEY` |
| `email-reloop` | `reloop` | a [Reloop](https://reloop.sh) account (hosted or self-hosted), a verified sending domain and its `rl_` API key | `RELOOP_API_KEY`, optional `RELOOP_API_URL` |
| `email-ses` | `ses` | an [AWS](https://aws.amazon.com/ses/) account, a verified SES identity and an IAM key allowed `ses:SendEmail` | `SES_REGION`, `SES_ACCESS_KEY_ID`, `SES_SECRET_ACCESS_KEY`, `aws4fetch` in `packages/email` |
| `email-console` | `console` | nothing | nothing — logs the rendered message |

Installing another provider is the same command again (`saasaloy add email-console`). Each provider adds its own row to the `email.providers` table, so both can be registered at once and `EMAIL_PROVIDER` picks between them per environment.

### Cloudflare Email Sending: the dashboard runbook

Two prerequisites the CLI **cannot** perform or verify — do them before expecting a send to work:

1. **Workers paid plan.** Email Sending is not on the free tier.
2. **Onboard a sending domain.** Cloudflare dashboard → **Compute** → **Email Service** →
   **Email Sending** → add your domain. The domain must already use Cloudflare DNS. Onboarding
   adds SPF, DKIM and DMARC records plus a `cf-bounce` subdomain automatically; wait for them to
   verify. `EMAIL_FROM` must be an address on that domain, or every send fails
   `sender_not_verified`.

The binding this module patches in:

```jsonc
"send_email": [{ "name": "EMAIL", "remote": false }]
```

`remote: false` is the shipped default so that installing this module never breaks the dev loop —
see [Sending for real from dev](#sending-for-real-from-dev) for the one-key flip that turns on a
live send, and why it isn't the default.

The module deliberately leaves `allowed_sender_addresses` unset so each project picks its own; add
it yourself to lock the Worker down to specific senders.

Known limits: 50 combined to/cc/bcc recipients, 5 MiB per message, 32 attachments, 16 KB of
headers. Errors arrive as `EmailError` with `code` one of `sender_not_verified`, `rate_limited`,
`too_large`, `invalid_message`, `provider_error`, the raw Cloudflare code kept in `providerCode`.
`E_INTERNAL_SERVER_ERROR` maps to `provider_error` with `retryable: true` — it is Cloudflare's
failure, not the message's.

### Plunk: the setup runbook

`email-plunk` sends with one `fetch` against `POST https://next-api.useplunk.com/v1/send`. There is
no SDK, no binding and no Cloudflare plan involved, so the provider behaves identically under
`wrangler dev`, under `vite dev` and in a deployed Worker.

1. **Verify a sending domain in Plunk** (dashboard → Project → Domain) and set `EMAIL_FROM` to an
   address on it. An unverified sender is rejected by Plunk, not by this code.
2. **Copy the secret key.** Plunk issues two, and only the `sk_...` one may send — a `pk_...` key
   returns 401. Put it in `packages/env/.env` as `PLUNK_API_KEY=sk_...` for dev (`saasaloy env` prompts for it), run `pnpm env:setup`, and run
   `wrangler secret put PLUNK_API_KEY` for production.
3. **Self-hosting only:** set `PLUNK_API_URL` to your instance's base URL. It defaults to the hosted
   API, so leave it unset otherwise. The URL must use HTTPS — the request carries your secret key,
   and the provider refuses a cleartext endpoint. Plain `http://` is accepted for localhost only,
   for running a local Plunk under `wrangler dev`; never point a production Worker at one.

Three behaviours worth knowing before your first send:

- **Every send upserts the recipient as a contact** in your Plunk project. That is Plunk's own
  behaviour. The provider omits `subscribed` from the payload on purpose: a new contact lands
  unsubscribed either way, and an explicit `false` would unsubscribe someone who had opted in.
- **Plunk has no plaintext field.** `/v1/send` takes a single `body`, so the `text` the core derived
  from your HTML is dropped and the message goes out HTML-only.
- **`messageId` is the first recipient's id.** A multi-recipient send gets one id per recipient and
  `EmailResult` carries one; the rest are in Plunk's dashboard against the same send.

Errors map on HTTP status, refined by Plunk's own `code`, with the raw value kept in `providerCode`:
429 → `rate_limited` (retryable), an oversize payload → `too_large`, 401/403/404/422 → `provider_error`
(not retryable — a bad key, a disabled project or a rejected payload cannot succeed on a resend), and
5xx or a failed request → `provider_error` with `retryable: true`. A retry without an `idempotencyKey`
can deliver twice. A repeated key answers 409 → `provider_error`, retryable only while the first
request still runs. See [Retry without a second delivery](#retry-without-a-second-delivery-idempotencykey).

### Resend: the setup runbook

`email-resend` sends with one `fetch` against `POST https://api.resend.com/emails`. There is no SDK, no binding and no Cloudflare plan involved, so the provider behaves the same under `wrangler dev` and in a deployed Worker. Resend has no self-hosted form, so there is no URL key.

1. **Verify a sending domain in Resend** (dashboard → Domains → Add Domain). Add the SPF and DKIM records Resend shows to your DNS, and wait until the domain reads Verified. Set `EMAIL_FROM` to an address on that domain. Resend rejects an unverified sender with a 403, which this provider reports as `provider_error`, not retryable.
2. **Create an API key** (dashboard → API Keys → Create API Key) with Sending access, limited to the verified domain. Put it in `packages/env/.env` as `RESEND_API_KEY=re_...` for dev (`saasaloy env` prompts for it), run `pnpm env:setup`, and run `wrangler secret put RESEND_API_KEY` for production.
3. **Set `EMAIL_PROVIDER=resend`.**

Behaviours worth knowing before your first send:

- **`to` goes out as one message to every recipient.** Resend caps `to` at 50 addresses. A longer list comes back as a 422 and surfaces as `provider_error`, not retryable.
- **`text` is kept.** The plaintext part the core derived from your HTML goes out beside the HTML. `replyTo` becomes Resend's `reply_to`, and it is omitted when unset.
- **`messageId` is Resend's email `id`.**

Errors map on HTTP status, refined by Resend's own code (the `name` field of its error body), with the raw value kept in `providerCode`: `rate_limit_exceeded` and any other 429 → `rate_limited` (retryable); `daily_quota_exceeded` and `monthly_quota_exceeded` → `rate_limited`, not retryable, because a resend in the same window fails again; `missing_api_key`, `restricted_api_key`, `suspended_api_key`, `validation_error` and `missing_required_field` → `provider_error`, not retryable; `application_error`, `service_unavailable`, any other 5xx and a failed request → `provider_error` with `retryable: true`. `invalid_idempotency_key` and `invalid_idempotent_request` (the key was used for another payload) → `invalid_message`; `concurrent_idempotent_requests` → `provider_error`, retryable. Any other code is `provider_error`, not retryable. The provider sends `Idempotency-Key` when the message has an `idempotencyKey`. Without one, a retry can deliver twice.

### Reloop: the setup runbook

`email-reloop` sends with one `fetch` against `POST https://reloop.sh/api/mail/v1/send`, with the API key in an `x-api-key` header. There is no SDK and no binding, so the provider behaves the same under `wrangler dev` and in a deployed Worker.

1. **Verify a sending domain in Reloop** and set `EMAIL_FROM` to an address on it. Reloop rejects an unverified sender, and this provider reports that rejection as `provider_error`, not retryable.
2. **Create an API key.** Put it in `packages/env/.env` as `RELOOP_API_KEY=rl_...` for dev (`saasaloy env` prompts for it), run `pnpm env:setup`, and run `wrangler secret put RELOOP_API_KEY` for production.
3. **Self-hosting only:** set `RELOOP_API_URL` to the origin of your instance, such as `https://mail.example.com`, with no path. The provider appends `/api/mail/v1/send`. It defaults to the hosted `https://reloop.sh`, so leave it unset otherwise. The URL must use HTTPS, because the request carries your API key. Plain `http://` is accepted for localhost only, for a local Reloop under `wrangler dev`.

Behaviours to know before your first send:

- **`replyTo` must be on the `from` domain or a parent of it.** Reloop rejects a reply address on any other domain. With `from: "app@mail.example.com"`, `replyTo: "support@example.com"` passes and `replyTo: "help@other.com"` fails with a 422 `validation_error`.
- **`messageId` is Reloop's email log id**, the `id` field of the response. It is the id that `GET /api/logs/v1/emails/{id}` and `POST /api/mail/v1/resend/{id}` take. The response's own `messageId` field is the SMTP header value, and the provider does not return it.
- **One send goes to every recipient.** `to` goes to Reloop as one array, capped at 50 addresses. A longer list comes back as a vendor error and surfaces as `provider_error`, not retryable.
- **Both `html` and the derived `text` go out**, so the message carries a plaintext part.

Errors map on HTTP status, refined by Reloop's own `code`, with the raw code kept in `providerCode` and the `errors[]` field detail of a `validation_error` kept in the message: 429 `rate_limited` → `rate_limited` (retryable), 402 `payment_required` → `rate_limited` (not retryable, because the quota stays spent), 413 `payload_too_large` → `too_large`, `invalid_idempotency_key` and `idempotency_key_reused` (the key was used for another body) → `invalid_message`, 409 `idempotency_in_progress` → `provider_error` (retryable), any other 400/401/403/404/409/422 → `provider_error` (not retryable), and 500/503 or a failed request → `provider_error` with `retryable: true`. The provider sends `Idempotency-Key` when the message has an `idempotencyKey`. Without one, a retry can deliver twice.

### Amazon SES: the setup runbook

`email-ses` sends with one signed `fetch` against `POST https://email.<SES_REGION>.amazonaws.com/v2/email/outbound-emails`, the SES v2 `SendEmail` call. `aws4fetch` signs the request with AWS Signature V4, so the module adds `aws4fetch` to `packages/email/package.json`. No AWS SDK and no binding is involved, so the provider behaves the same under `wrangler dev` and in a deployed Worker.

1. **Verify an identity in SES.** In the AWS console, open **Amazon SES** → **Identities** → **Create identity** in the region you will send from. Verify a domain (SES gives you DKIM CNAME records to add to your DNS) or a single email address. Set `EMAIL_FROM` to an address on that identity. An identity is verified per region, so `SES_REGION` must name the same region.
2. **Request production access.** A new SES account is in the sandbox: it sends only to verified addresses, and at most 200 messages a day. Open **Account dashboard** → **Request production access**, describe your mail type and your bounce handling, and wait for AWS to approve it. Until then, a send to an unverified recipient fails with `MessageRejected`.
3. **Create an IAM user that may only send.** In **IAM** → **Users**, create a user with no console access and attach this inline policy, then create an access key for it:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Effect": "Allow", "Action": "ses:SendEmail", "Resource": "*" }
     ]
   }
   ```

   To restrict the user to one identity, replace `*` with the identity ARN, `arn:aws:ses:<region>:<account-id>:identity/<domain>`.
4. **Set the three keys.** Put `SES_REGION`, `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY` in `packages/env/.env` for dev (`saasaloy env` prompts for them), run `pnpm env:setup`, and run `wrangler secret put` for each key in production. `SES_REGION` must be a region name such as `us-east-1`. The provider refuses any other value before it sends a request.

Three behaviours worth knowing before your first send:

- **One message goes to every recipient.** `to` becomes `Destination.ToAddresses`, so every recipient sees the others. SES caps a message at 50 recipients, and a larger list fails as `provider_error`, not retryable.
- **The message carries both parts.** The HTML goes to `Body.Html` and the `text` the core derived goes to `Body.Text`, each with `Charset: "UTF-8"`. `messageId` is the SES `MessageId`.
- **The provider never retries.** It calls only `AwsClient.sign()`, because `AwsClient.fetch()` retries up to ten times on its own. SES takes no idempotency key, so the provider ignores `idempotencyKey`, and a caller that retries a `retryable` failure can deliver the message twice.

Errors map on the HTTP status, refined by the SES error type from the `x-amzn-ErrorType` header or the body, with the type kept in `providerCode`: `TooManyRequestsException` (429) → `rate_limited`, retryable; `LimitExceededException` → `rate_limited`, not retryable, because a resend in the same quota window fails again; `MailFromDomainNotVerifiedException` → `sender_not_verified`; `SendingPausedException`, `AccountSuspendedException`, `MessageRejected`, `BadRequestException` and `NotFoundException` → `provider_error`, not retryable; 5xx or a failed request → `provider_error`, retryable. A sandbox rejection ("Email address is not verified") arrives as `MessageRejected` and is `provider_error` for now.

### Local development

Use `email-console` and `EMAIL_PROVIDER=console`. Nothing sends, the rendered message goes to the
Worker's log, and `send()` returns a synthetic `console-<uuid>` message id. Because the provider is
registered through the same registry, the code path under test is the real one — only the transport
differs.

`EMAIL_FROM` may stay blank under `console`. The core then takes the sender from the provider's `defaultFrom`, which is `dev@localhost`. To show another sender in the log, set `EMAIL_FROM`. A test that builds its own registry can pass `consoleEmail({ from: "app@test.local" })` instead. Do not edit `providers.generated.ts`, because the CLI rewrites it on every run.

> [!WARNING]
> **Never set `EMAIL_PROVIDER=console` in a deployed environment.** Writing the message to the log
> is the whole point of this provider, so it logs the body in full — which means recipient
> addresses, whatever the template rendered, and any one-time link in it: password resets, magic
> links, invitations. In production that is a credential sitting in your log retention, readable by
> anyone with dashboard access. The provider is for `wrangler dev` and tests; production selects a
> real one.

#### Sending for real from dev

A `send_email` binding only reaches Cloudflare's Email Sending API when it is marked `remote`. To
prove the path end to end, flip the one key in `apps/api/wrangler.jsonc`:

```jsonc
"send_email": [{ "name": "EMAIL", "remote": true }]
```

then run `wrangler dev` (not `vite dev`) with `EMAIL_PROVIDER=cloudflare` and a `EMAIL_FROM` on
your onboarded domain. Mail actually leaves your machine.

**Flip it back when you're done, and here is why it isn't the default.**
`@cloudflare/vite-plugin` opens a remote proxy session at startup for *any* `remote: true` binding,
before it knows or cares which email provider you selected. If it can't authenticate, the Vite dev
loop doesn't start at all — so with the flag on, `pnpm --filter @repo/api dev` fails for every
teammate who hasn't set up Cloudflare credentials:

```text
⎔ Establishing remote connection...
error when starting dev server:
Error: Failed to start the remote proxy session. Error reloading remote server: In a
non-interactive environment, it's necessary to set a CLOUDFLARE_API_TOKEN environment variable
for wrangler to work.
```

Nothing in that message mentions email. If you see it, either authenticate (`wrangler login`, or
set `CLOUDFLARE_API_TOKEN`) or set the binding back to `"remote": false`. Developing on
`EMAIL_PROVIDER=console` does **not** exempt you — the binding is read before provider selection
happens.

If you *are* authenticated, `remote: true` starts fine and you may never see this — a past
`wrangler login` persists in `~/.config/.wrangler/` and keeps working long after you've forgotten
it. That's exactly why the default is `false`: the failure lands on whoever cloned the repo next,
not on the person who set the flag.

## Writing a custom provider in your own project

You don't need a registry module to add a provider — a file and a line will do. Implement
`EmailProvider` in `packages/email/src/providers/<name>.ts`:

```ts
import { EmailError } from "../provider";
import type { EmailEnv, EmailProvider, EmailResult, ResolvedEmailMessage } from "../provider";

export function postmark(): EmailProvider {
  return {
    name: "postmark", // the value EMAIL_PROVIDER must hold
    async send(env: EmailEnv, message: ResolvedEmailMessage): Promise<EmailResult> {
      let response: Response;
      try {
        response = await fetch("https://api.postmarkapp.com/email", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-postmark-server-token": String(env.POSTMARK_TOKEN ?? ""),
          },
          body: JSON.stringify({
            From: message.from,
            To: message.to.join(","),
            Subject: message.subject,
            HtmlBody: message.html,
            TextBody: message.text,
          }),
          // Bound the call. Without this a hung provider holds the Worker's response
          // open until the platform kills it, and the caller gets no `EmailError` at all.
          signal: AbortSignal.timeout(10_000),
        });
      } catch (cause) {
        // The request never completed — a timeout, DNS, TLS, a dropped connection.
        // Retryable either way; the abort is worth naming so logs distinguish it.
        const timedOut = cause instanceof DOMException && cause.name === "TimeoutError";
        throw new EmailError(
          "provider_error",
          timedOut ? "postmark: request timed out" : "postmark: request failed",
          { retryable: true, cause },
        );
      }

      if (!response.ok) {
        throw new EmailError("provider_error", `postmark: ${response.status}`, {
          retryable: response.status === 429 || response.status >= 500,
          providerCode: String(response.status),
        });
      }

      let body: { MessageID?: string };
      try {
        body = (await response.json()) as { MessageID?: string };
      } catch (cause) {
        // A 2xx we can't parse. Re-sending is unlikely to help.
        throw new EmailError("provider_error", "postmark: unreadable response", { cause });
      }

      // Don't take the cast's word for it — `EmailResult.messageId` is a string, and
      // returning `undefined` here would break that contract silently.
      if (!body.MessageID) {
        throw new EmailError("provider_error", "postmark: response carried no MessageID");
      }
      return { messageId: body.MessageID };
    },
  };
}
```

Then register it by hand in `src/index.ts`:

```ts
// Add the import; `defineEmail` is already imported at the top of this file.
import { postmark } from "./providers/postmark";

// Then add the call after the spread of the generated rows.
export const email = defineEmail({ providers: [...emailProviders, postmark()] });
```

Contract notes:

- The core hands you a **resolved** message: `from` filled in from the message, then `EMAIL_FROM`,
  then your provider's optional `defaultFrom`; `to` normalized to an array; `text` derived from
  `html`. Don't re-implement any of that. Leave `defaultFrom` unset on a provider that sends real
  mail, so a missing sender fails as `invalid_message`. Only a provider that sends nothing, such as
  `console`, sets it. A real provider also needs `EMAIL_FROM` in the env check: the email core
  requires it for every provider except `console`.
- Normalize failures into `EmailError` with one of the four `code` values a provider may raise
  (`sender_not_verified`, `rate_limited`, `too_large`, `provider_error` — `invalid_message` is the
  core's, except for a key your vendor refuses), set `retryable` honestly, and keep the vendor's
  own code in `providerCode`. Default to
  `provider_error` / `retryable: false` for anything you don't recognize — a wrong `retryable: true`
  means duplicate mail. Cover *every* path out of the call, not just a non-2xx status: a rejected
  request, an abort, and an unparseable body each reach the caller otherwise.
- The core is a backstop, not a substitute. Anything that escapes your `send()` without being an
  `EmailError` is wrapped as `provider_error` / `retryable: false`, with the original kept in
  `cause` — so a caller can always branch on `code`. Relying on that costs you the accurate
  `retryable` only you can determine.
- `message.idempotencyKey` is optional. When your vendor deduplicates on a key, send the caller's
  key and nothing when there is none. When it does not, ignore the field and say so in a comment.
- Pass `redirect: "manual"` to `fetch` and refuse a 3xx answer when the request carries a credential.
  Workers throw on `redirect: "error"`, and Node does not, so a unit test does not show it.
- Read secrets off the `env` you're handed. `process.env` does not exist on Workers.
- Any npm dependency belongs in `packages/email/package.json`, not in another workspace — only this
  package touches provider SDKs (ADR 0020).

## Wiring recipes

`dependsOn` is a hard prerequisite list, so `waitlist` and `auth` do not depend on `email`. A module says *"use `email` if it is installed"* with `when: { installed: ["email"] }` on a file or a patch (ADR 0054). `auth` does that for its password reset mail. `waitlist` does not yet, so wire it yourself with the recipe below.

### `waitlist` — confirm a signup

In `apps/api/src/routes/waitlist.ts`, after the insert succeeds:

```ts
import { createEmail } from "@repo/email";
import { welcome } from "@repo/email/templates/welcome";

// …inside the POST handler, after the row is written:
c.executionCtx.waitUntil(
  createEmail(c.env)
    .send({ to: email, ...welcome({ name: email, appName: "Acme", ctaUrl: "https://acme.com" }) })
    .catch((error) => console.error("waitlist email failed", error)),
);
```

`waitUntil` on purpose: the row is already saved, so a mail outage must not turn a successful
signup into an error for the user.

### `auth` — password reset (shipped) and email verification (manual)

**Password reset needs no wiring.** With `auth` and `email` both installed, `auth` ships `packages/auth/src/plugins/reset-password-mail.ts`, the template `src/templates/reset-password.ts` in this package, and the `plugins` and `package.json` patches that connect them. Each one carries `when: { installed: ["email"] }`, so `saasaloy add email` writes them in a project that already has `auth`, and `saasaloy remove email` takes them away. The `saasaloy-auth` skill, section "Password reset mail", covers the endpoint, the link and the failure modes. Edit the template here like `welcome.ts`.

**Email verification is still yours to wire.** Follow the reset plugin's pattern: a Better Auth plugin whose `init()` returns the sender, pushed into `auth`'s `plugins` array in `packages/auth/src/auth.ts`, so `auth.ts` itself names no email code.

```ts
import { env } from "cloudflare:workers";
import type { BetterAuthPlugin } from "better-auth";
import { createEmail, html, layout } from "@repo/email";
import type { EmailEnv } from "@repo/email";

export function verificationMail() {
  return {
    id: "verification-mail",
    init: () => ({
      options: {
        emailVerification: {
          sendVerificationEmail: async ({ user, url }: { user: { email: string }; url: string }) => {
            await createEmail(env as unknown as EmailEnv).send({
              to: user.email,
              subject: "Verify your email",
              html: layout({ title: "Verify your email", content: html`<p><a href="${url}">Confirm this address</a></p>` }),
            });
          },
        },
      },
    }),
  } satisfies BetterAuthPlugin;
}
```

Then set `requireEmailVerification: true` in `auth`'s `emailAndPassword`. `packages/auth` reads `cloudflare:workers`' importable `env` because its `auth` export is a module-scope singleton, which is the one place `createEmail` is not handed a request's `c.env`. Do not turn `requireEmailVerification` on before a provider is installed and `EMAIL_PROVIDER` is set: sign-up will appear to hang.

`auth.ts` builds two instances: `auth` for the client session at `/auth` and `adminAuth` for the admin session at `/admin/auth`. Both mails go on `auth`, where clients sign up. Both instances read one `users` and one `accounts` table, so a verified email and a new password count on both. See the `saasaloy-auth` skill.

### Prove it with the contract suite

A project with testing on has `packages/email/src/testing/contract.ts`, the cases every `email` provider passes. Call it from a test file beside your provider:

```ts
// packages/email/src/providers/mine.contract.test.ts
import { emailContract } from "../testing/contract";
import { mine } from "./mine";

emailContract("mine", () => mine(), {
  env: () => ({ MINE_API_KEY: "test" }),
  http: {
    accepted: { body: { id: "msg_1" } },
    worker: {
      make: (exports: { mine: typeof mine }) => exports.mine(),
      module: new URL("mine.ts", import.meta.url),
    },
  },
});
```

`accepted` is the reply your vendor gives to a request it takes, copied from its docs. The suite answers every request with it, so nothing reaches the vendor. Add the failures you know to `failures.recorded`, each with the status and body and the code it maps to. A provider on a binding leaves `http` out and passes the binding in `env`.

The cases under "in the Workers runtime" run your file in `workerd` through `@repo/workers-testing`. They catch what Node hides: Workers throw on `redirect: "error"`, and they follow a 3xx to another host with your credentials unless you set `redirect: "manual"` and refuse the 3xx. `make` is copied into the Worker, so it may use its argument and nothing else from your file.

`liveKeys` names the env keys that reach the real vendor. That one case sends a real email, and it runs only when each key, `CONTRACT_EMAIL_FROM` and `CONTRACT_EMAIL_TO` are set in the shell. With testing off, run `saasaloy testing tests-after` to get the file.

## Removal

Remove the providers first. `email-console`, `email-cloudflare`, `email-plunk`, `email-reloop`, `email-resend`, `email-ses` and `email-react` each depend on `email`, so `remove email` refuses while any of them is installed. `subscription` depends on `email` too, so remove `subscription` first or keep `email`. `--force` overrides the refusal, and it leaves the dependents broken.

`saasaloy remove email-<provider>` deletes the provider file, and the render without the module drops its row from `providers.generated.ts`. A provider that wrote a secret reader (`email-plunk`, `email-reloop`, `email-resend` and `email-ses` ship `env.ts`) loses that file too. Removing `email-ses` also takes `aws4fetch` out of `packages/email/package.json`.

`saasaloy remove email` then deletes the `packages/email` workspace (`index.ts`, `define.ts`, `provider.ts`, `render.ts`, `templates/welcome.ts`, `env-preset.ts`) and drops the `api.envPresets` row that adds the email preset to `apps/api/src/env.generated.ts`. The same run takes the `@repo/email` line out of `apps/api/package.json`, because the render without the module has no such line. Run `pnpm install` afterwards. A file you edited by hand since `add` stays on disk, untracked, with one line in the report. `remove` does not edit `packages/env/.env`, so delete the `EMAIL_PROVIDER` and `EMAIL_FROM` lines by hand.

Every route or job that imports `@repo/email` stops compiling. Search for the import before you remove, and delete or replace each call site.

## Failure modes

- `EMAIL_PROVIDER is not set.` thrown by `createEmail(env)`. The key is required even with one provider installed. Set it in `packages/env/.env` and run `pnpm env:setup`.
- `EMAIL_PROVIDER is "<x>", which is not registered.` The value names a provider that is not installed. The message lists the registered names. Fix the value or `saasaloy add email-<x>`.
- `EmailError("invalid_message")` with `No sender address: set EMAIL_FROM, or pass \`from\` on the message. The <name> provider has no default sender of its own.` Set `EMAIL_FROM` or pass `from`.
- `EmailError("invalid_message")` with `No recipients`. The `to` array is empty. Check the caller.
- `EmailError("invalid_message")` with `Empty idempotencyKey`, or with `the idempotency key must hold 1 to <n> printable ASCII characters`. The caller built a bad key. Leave the field out, or make the key from the event.
- `EmailError("invalid_message")` with `providerCode` `invalid_idempotent_request` (Resend) or `idempotency_key_reused` (Reloop). One key names two different messages. Make one key per message, and send the same content on a retry.
- `EmailError("provider_error")` with ``No `<binding>` Email Sending binding on this Worker's env.`` from `email-cloudflare`. Add the `send_email` entry to `apps/api/wrangler.jsonc`.
- `EmailError("provider_error")` with ``No `PLUNK_API_KEY` on this Worker's env.`` from `email-plunk`. Set the key in `packages/env/.env` and run `pnpm env:setup`, or `wrangler secret put PLUNK_API_KEY` for a deployed Worker.
- `EmailError("provider_error")` with ``No `RESEND_API_KEY` on this Worker's env.`` from `email-resend`. Set the key in `packages/env/.env` and run `pnpm env:setup`, or `wrangler secret put RESEND_API_KEY` for a deployed Worker.
- `EmailError("provider_error")` with ``No `RELOOP_API_KEY` on this Worker's env.`` from `email-reloop`. Set the key in `packages/env/.env` and run `pnpm env:setup`, or `wrangler secret put RELOOP_API_KEY` for a deployed Worker.
- `EmailError("provider_error")` with ``No `SES_REGION` on this Worker's env.`` (or `SES_ACCESS_KEY_ID`, `SES_SECRET_ACCESS_KEY`) from `email-ses`. Set the key in `packages/env/.env` and run `pnpm env:setup`, or `wrangler secret put <key>` for a deployed Worker.
- `EmailError("provider_error")` with `<provider>: refused redirect (HTTP <status>)`, not retryable. The vendor URL answered a redirect, and the provider does not follow one, because the request carries your credential. Check `PLUNK_API_URL` or `RELOOP_API_URL` for a wrong host or a missing `https`.
- `EmailError("provider_error")` with `<provider>: request failed`, on every send from a Worker, with `Invalid redirect value` in `cause`. The provider file is older than the fix for `redirect: "error"`, which Workers refuse. Run `saasaloy update`.
- `EmailError("provider_error")` with `<provider>: send failed`. The provider threw a raw error, and the core wrapped it with `retryable: false`. Read `cause` for the vendor error.
- Any other `EmailError`. Branch on `code` (`sender_not_verified`, `rate_limited`, `too_large`, `invalid_message`, `provider_error`), never on the message. Retry only when `retryable` is true. The vendor code is in `providerCode`.

## Boundaries to honor

- **`export const email = defineEmail({ providers: [...emailProviders] })` keeps its spread.** `emailProviders` comes from `./providers.generated.ts`, which the CLI writes from every `email.providers` row on every run. A provider of your own goes after the spread, never in the generated file: the CLI overwrites it, and `saasaloy update` refuses when it was edited.
- **Only `packages/email` talks to a provider's SDK or binding.** Everything else imports
  `@repo/email` (ADR 0020).
- **`EMAIL_PROVIDER` never gets a default**, in code or in an example.
- **No retry inside the package.** Use `waitUntil` or an explicit `await` with a catch; retry
  belongs to a queue.
- **Escape by default.** Interpolate through the `html` tag; reach for `raw()` only on markup you
  constructed.
- **Templates stay plain functions** returning `{ subject, html, text? }` — no rendering framework
  in the api Worker's bundle.

## Next

Run `saasaloy-email-react` to design a template in React, or `saasaloy-auth` to send the password reset mail.
