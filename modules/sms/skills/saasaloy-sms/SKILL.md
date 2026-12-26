---
name: saasaloy-sms
description: Runbook for the sms capability — a provider-agnostic text sender in packages/sms with per-provider modules (sms-console for development, sms-khudebarta, sms-whiteinfobd, sms-bulksmsdhaka and sms-growaloy for Bangladesh). Use when sending an SMS from a route, passing an idempotency key so a retry sends once, checking the delivery status of a sent message, authoring an SMS template, choosing or switching SMS_PROVIDER, estimating what a body costs in segments, writing a custom SMS provider, logging a send to the sms_messages table, counting sends for a send limit, reading the admin SMS log, or working out what consent and STOP handling the project still owes.
---

# sms — provider-agnostic texting from `packages/sms`

`packages/sms` (`@repo/sms`) is the capability core: a template convention, a segment
estimator, and a **provider registry**. It has **zero runtime dependencies** and knows nothing
about any particular SMS service. Each provider ships as its own module — `sms-console` (dev)
`sms-khudebarta`, `sms-whiteinfobd`, `sms-bulksmsdhaka` and `sms-growaloy` (Bangladesh) today — dropping one file into `src/providers/` and registering itself in the array in
`src/index.ts`.

Callers import `@repo/sms`, call `createSms(env)`, and never learn which provider is active.

It is the same shape as `@repo/email`, on purpose, with **three deliberate differences**: `from` is
optional and unvalidated, `retryable` is enforced by the core rather than trusted to the provider,
and there is no `render.ts`. Each one is called out where it bites.

## Send from a route

```ts
// apps/api/src/routes/signup.ts
import { Hono } from "hono";
import { createSms } from "@repo/sms";
import { verificationCode } from "@repo/sms/templates/verification-code";

const signup = new Hono();

signup.post("/verify", async (c) => {
  const texts = createSms(c.env);
  await texts.send({
    to: "+14155550123",
    ...verificationCode({ code: "123456", appName: "Acme", expiresInMinutes: 10 }),
  });
  return c.json({ ok: true });
});

export default signup;
```

The import is `@repo/sms` — the real package name — not `@sms/...`. `@sms` is only the
**file-placement alias** `saasaloy.json` uses to resolve a module's `files[].target` when copying
files onto disk; it is not a TypeScript or Vite import alias.

`createSms(env)` takes the **whole env**, not one secret, because which key the active provider
reads is precisely what a route isn't supposed to know. It throws immediately when `SMS_PROVIDER`
is unset or names a provider that isn't installed, with the registered names in the message.

**Recipients must be E.164** — a `+`, the country code, then the national number, digits only
(`+14155550123`). The core validates the shape and rejects anything else as `invalid_message`
before a provider is reached. It does **not** normalize: turning `(415) 555-0123` into E.164 needs
a ~145 kB phone-number library and a default country this package can't know. Normalize at your
edge — a form, a signup handler — and store E.164.

### Idempotency key: make a retry send once

`idempotencyKey` is optional on every send. It names the send, so a vendor that deduplicates on it sends and charges once however many times the same call is retried (ADR 0078). Today `sms-growaloy` is the only provider whose vendor reads it; every other provider ignores it, so passing one is always safe.

- **Make it from the event**, such as `order-<order.id>-shipped`, or one `crypto.randomUUID()` per login-code request. Make a new key for every new message: a reused key can make the vendor answer with the first message and send nothing new. `sms-growaloy` notices that and throws `invalid_message`.
- **Never put an OTP code, or a hash of one, in the key.** A 6-digit code has 10^6 values, so a hash is easy to reverse, and a key can appear in logs and error text.
- **An empty or whitespace-only key** raises `invalid_message` before the provider is called. The core does not trim the key and sets no length cap; `sms-growaloy` caps it at 128 characters.

```ts
// One key per code request. A retry of the same request reuses it, so the person gets one SMS.
const key = crypto.randomUUID();
const message = { to: user.phone, ...verificationCode(props), idempotencyKey: key };
try {
  await texts.send(message);
} catch (error) {
  // `retryable` on provider_error is true only when the vendor deduplicates on the key you sent.
  if (error instanceof SmsError && error.code === "provider_error" && error.retryable) {
    await texts.send(message); // same key: a message the first try already sent is not sent again
  } else {
    throw error;
  }
}
```

Do not retry `rate_limited` at once: `SmsError` carries no `Retry-After`, and an immediate retry gets the same answer.

### Check delivery: ask what became of a send

`createSms(env).status(messageId)` asks the selected provider what became of a message, by the `messageId` that `send()` returned (ADR 0079). It answers an `SmsDeliveryReport` and never throws:

- `status`: `delivered`, `sent` (with the carrier, no report yet), `pending` (still with the vendor), `rejected` (it will not arrive) or `unknown`.
- `text` and `providerCode`: the vendor's own status word and code, verbatim, for a log or an admin trace.
- `deliveredAt`: a `Date`, only on `delivered`, when the vendor states one.
- `httpStatus`: only when the vendor answered with a status other than 200.
- `reason`: only on `unknown`. `unsupported` means the provider has no lookup, `not_configured` means its key is not set, and `timeout`, `request_failed`, `redirect`, `http_error`, `unreadable`, `id_mismatch` and `undocumented_status` name a failed or untrusted answer.

Today `sms-growaloy` is the only provider with a lookup; every other provider answers `unknown` with `reason: "unsupported"`. Treat `unknown` as "no answer", never as a failure of the send. Check some seconds after the send, for example on `c.executionCtx.waitUntil`, because a fresh message is still `pending`. Ask the provider that sent the message: a log row that names another provider gets no useful answer from this one.

```ts
const { messageId } = await texts.send(message);
c.executionCtx.waitUntil(
  (async () => {
    await new Promise((resolve) => setTimeout(resolve, 20_000));
    const report = await texts.status(messageId);
    console.log({ messageId, ...report });
  })()
);
```

### Awaiting vs. `waitUntil` — decide per message

The package **never retries**, deliberately: a retry loop inside a request handler holds the
Worker's response open. Choose how a failure should behave instead.

Both branches below sit inside a route handler like the one above, so `c` is the Hono context.

```ts
import { SmsError } from "@repo/sms"; // alongside `createSms` — needed by the catch below

const texts = createSms(c.env);

// Non-critical (a shipping notification): don't make the user's request wait on it, and
// don't let an SMS outage fail an operation that already succeeded.
c.executionCtx.waitUntil(
  texts.send({ to: user.phone, ...shipped(props) }).catch((error) => console.error("sms failed", error)),
);

// Critical (a verification code): the caller is staring at a "enter the code" screen and
// must be told it never arrived.
try {
  await texts.send({ to: user.phone, ...verificationCode(props) });
} catch (error) {
  if (error instanceof SmsError && error.retryable) return c.json({ error: "try_again" }, 503);
  throw error;
}
```

The lean is further toward `await` than it is for email. An SMS is usually the *only* channel
carrying its payload — nobody has a second copy of a one-time code — so a silent failure inside
`waitUntil` strands the user on a screen waiting for something that will never come.

## Env checklist (`add sms` prints this)

| Var | What |
|---|---|
| `SMS_PROVIDER` | Which registered provider sends: `console`, `khudebarta`, `whiteinfobd`, `bulksmsdhaka`, `growaloy`, … |
| `SMS_FROM` | Default sender — an E.164 number, a short code, or an alphanumeric id |

The comment above each key in `packages/env/.env.example` states when the key is required, and the `saasaloy-env` skill explains the marker lines.

`SMS_PROVIDER` has **no default** on purpose. A default would mean a production deploy can
silently stop sending, or a test run can silently start — both are worse than a startup error that
names the providers you actually have.

The core never asks for a missing `SMS_FROM`, which is where this differs from `EMAIL_FROM`. Whether a sender is required
is a fact about the *provider's configuration*, not about the message: a Twilio account sending
through a Messaging Service assigns the sender itself, and one sending from a purchased number
can't send without it. No core-level rule states that correctly, so the core resolves `SMS_FROM`
when it's there, passes `from` through untouched, and leaves "I need a sender" to the provider that
actually needs one.

**`from` is never validated.** `to` is checked against E.164 and `from` isn't, because a sender is
legitimately a phone number, a short code (`61011`), an alphanumeric sender id (`ACME`) or a
messaging-pool id — the rule that governs `to` would reject three of the four. Alphanumeric sender
ids are also not accepted everywhere (the US and Canada don't take them at all), which is one more
reason the answer belongs to the provider.

## Templates: `(props) => { body }`

A template is a plain function in `src/templates/`. There is no registry and no discovery step —
import the one you want. `src/templates/verification-code.ts` is the worked example; copy it to
start a new one.

```ts
import type { SmsTemplate } from "../provider";

export interface ShippedProps { orderId: string; trackingUrl: string }

export const shipped: SmsTemplate<ShippedProps> = ({ orderId, trackingUrl }) => ({
  body: `Order ${orderId} is on its way. Track it: ${trackingUrl}`,
});
```

**There is no `render.ts`, and there shouldn't be.** `@repo/email` has an entire rendering module —
an escaping `html` tag, a `layout` wrapper, a plaintext deriver — and none of it has an analogue
here. An SMS body is plain text all the way to the handset: no markup for a caller's value to
inject, no layout to wrap it in, no alternative part to derive. Copying that module across would be
symmetry for its own sake.

What replaces escaping as the thing to be careful about is **length**, because on this channel
length is money.

## Segment counting: what a body actually costs

Nothing is truncated and nothing is blocked. The core measures and reports; what to do about a
three-part message is a product decision it has no business making. Every resolved message carries
`estimatedSegments`, and the same function is exported for use before a send:

```ts
import { countSegments, measureSegments } from "@repo/sms";

countSegments("Your code is 123456");
// 1

measureSegments("Your code is 123456 ✅");
// { encoding: "ucs-2", units: 21, segments: 1 }
```

The rules, which are not the ones most people carry in their head:

| | Single message | Each part of a longer one |
|---|---|---|
| **GSM-7** (plain Latin text) | 160 septets | **153** |
| **UCS-2** (anything else) | 70 UTF-16 code units | **67** |

- **The concatenated figures are lower** because a User Data Header telling the handset how to
  reassemble the parts eats the difference. 161 characters is two parts of 153, not 160 + 1.
- **Nine characters cost two septets each** — `^ { } \ [ ~ ] |` and `€`. They are still GSM-7, but
  each is sent as an escape plus the character. This is why a length-only estimate is silently
  wrong, and `€` makes it wrong for any European price string.
- **One character outside GSM-7 re-encodes the whole message.** A single emoji, a curly quote
  pasted from a word processor, or a Cyrillic name drops the entire body to UCS-2 and its
  70-character budget. Smart quotes are the usual culprit and the hardest to spot.
- **A two-unit character never straddles a part boundary.** An escape pair or a UTF-16 surrogate
  pair moves whole into the next part, leaving a unit unused behind it — so 153 tildes is three
  parts, not two. The counter models this.

**Known inaccuracy: toll-free senders.** A US/CA toll-free number uses a 16-bit concatenation
reference and gets **152/66** per part instead of 153/67, so a long message from one can need one
part more than reported. The core is handed a `from` it deliberately doesn't parse, so it cannot
know the sender's type. Documented rather than modelled; if it matters to your subscription, check
against your provider's own figure.

Providers are not asked to report their own count, and `SmsResult` has no field for one. Twilio
returns `num_segments: 0` for anything sent through a Messaging Service — the sender isn't assigned
yet — so a provider-reported number is missing in exactly the case a pooled sender is used. Two
numbers that legitimately disagree is worse than one estimate whose name says it's an estimate.

## Providers

| Module | Provider name | Needs | What differs |
|---|---|---|---|
| `sms-console` | `console` | nothing | logs the message and its segment count |
| `sms-khudebarta` | `khudebarta` | a Khudebarta account, an API key and secret, a registered sender id | sends to Bangladeshi (`+880`) numbers only |
| `sms-whiteinfobd` | `whiteinfobd` | a White Info BD account, an API key, a whitelisted caller IP, an approved sender id | sends to Bangladeshi (`+880`) numbers only |
| `sms-bulksmsdhaka` | `bulksmsdhaka` | a Bulk SMS Dhaka account, an API key, an approved sender id or non-masking `1234` | sends to Bangladeshi (`+880`) numbers only |
| `sms-growaloy` | `growaloy` | a Growaloy organization approved by Growaloy's verification (KYC), an API key with `messages:write` and `messages:read`, wallet balance | sends to Bangladeshi (`+880`) numbers only; honors `idempotencyKey`; answers `status()`; no sender |

Installing another provider is the same command again (`saasaloy add sms-<provider>`). Each provider adds its own row to the `sms.providers` table, so several can be registered at once and `SMS_PROVIDER` picks between them per environment.

There is no Cloudflare-native provider and there won't be one: Cloudflare has no SMS product, and
its own Workers documentation points at Twilio over `fetch`. `sms` is the first capability where
every provider is a third-party HTTP call.

### Local development

Use `sms-console` and `SMS_PROVIDER=console`. Nothing sends, the message goes to the Worker's log
with its segment count, and `send()` returns a synthetic `console-<uuid>` message id. Because the
provider is registered through the same registry, the code path under test is the real one — only
the transport differs.

This provider earns its place more than `email-console` does. Email's alternative is onboarding a
domain you probably already own; the alternative here is buying a number and registering an A2P
10DLC campaign, which takes days and costs money before the first message goes anywhere.

> [!WARNING]
> **Never set `SMS_PROVIDER=console` in a deployed environment.** Writing the message to the log is
> the whole point of this provider, so it logs the body in full — and on this channel the body is
> typically a **live one-time code**, printed next to the phone number it was issued to. In
> production that is a working second factor sitting in your log retention, readable by anyone with
> dashboard access. The provider is for `wrangler dev` and tests; production selects a real one.

### Khudebarta (Bangladesh)

`sms-khudebarta` sends through [Khudebarta](https://khudebarta.com/), a Bangladeshi bulk-SMS gateway, with one HTTPS `POST` to `/sendtext`. It adds no npm dependency and no binding.

Setup:

1. Open a Khudebarta account and get the API key and the secret key from the portal.
2. Register a sender id (masking or non-masking) with Khudebarta. The gateway rejects a sender it has not approved.
3. Run `saasaloy add sms-khudebarta`.
4. Put `KHUDEBARTA_API_KEY` and `KHUDEBARTA_SECRET_KEY` in `packages/env/.env` for local work (`saasaloy env` prompts for both, `pnpm env:setup` distributes them), and set them with `wrangler secret put` for a deployed Worker.
5. Set `SMS_PROVIDER=khudebarta` and `SMS_FROM` to the registered sender id.

Leave `KHUDEBARTA_API_URL` unset unless Khudebarta gave your account a different host. It defaults to `https://portal.khudebarta.com:3770`. An override must use HTTPS: Workers strip a custom port from a plain `http://` subrequest, so the vendor's documented HTTP endpoint on `:3775` lands on port 80 and every send fails. The provider does not check the scheme.

What this provider does differently:

- **Bangladesh only.** Every recipient must be `+880` followed by ten digits. Any other number raises `invalid_number`, and the check covers the whole `to` list before the first request goes out, so nothing is sent. International traffic needs another provider.
- **`SMS_FROM` is required here.** The gateway needs a sender id on every message, so a send with no `from` and no `SMS_FROM` raises `invalid_message`.
- **One request per recipient.** The gateway's bulk form reports one status for the whole batch, which hides a partial rejection. The provider sends to each recipient in turn and throws on the first rejection. Recipients before it stay sent, and the error does not say how many.
- **One subrequest per recipient.** Cloudflare allows 50 subrequests per invocation on the free plan and 1000 on paid, so a large `to` list fails partway. Put a broadcast on the `queue` capability, one job per recipient or per small batch.
- **A 15-second timeout per request.** A timeout raises `provider_error` with `retryable: false`, because the gateway may already have accepted and billed the message.
- **Only status `-62` is retryable.** It is the one code where the gateway confirms it did not accept the message. `providerCode` carries the gateway's numeric status on every rejection, so a wrong API key reads `account_error` with `providerCode: "-66"`.

Delivery reports, inbound messages and the balance API are not wired up. `messageId` is the gateway's `Message_ID`, which is the key a later delivery-report feature would match on.

### White Info BD (Bangladesh)

`sms-whiteinfobd` sends through [White Info BD](https://sms.whiteinfobd.com/), a Bangladeshi bulk-SMS gateway, with one HTTPS `POST` to `/api/v1/messages` per recipient. The API key goes in an `Authorization: Bearer` header, never in the URL. It adds no npm dependency and no binding.

Setup:

1. Open a White Info BD account and get the API key from the dashboard. The docs also call it the API token; it is the same value.
2. Whitelist the IP that calls the gateway, or ask White Info BD to turn the whitelist off for the account. See "Fixed egress IP" below before you deploy.
3. Get a sender id approved for the account. The gateway rejects an unapproved sender with code `2005`.
4. Run `saasaloy add sms-whiteinfobd`.
5. Put `WHITEINFOBD_API_KEY` in `packages/env/.env` for local work (`saasaloy env` prompts for it, `pnpm env:setup` distributes it), and set it with `wrangler secret put` for a deployed Worker.
6. Set `SMS_PROVIDER=whiteinfobd` and `SMS_FROM` to the approved sender id.

Leave `WHITEINFOBD_API_URL` unset unless White Info BD gave your account a white-label host, or you send through a relay. It defaults to `https://sms.whiteinfobd.com`. The provider sends the Bearer key to whatever host it names.

#### Fixed egress IP

The gateway checks the caller's IP against the account's whitelist and rejects any other IP with code `2003`. A Cloudflare Worker has no fixed outbound IP, so a deployed Worker can fail every send even with a correct key. Ask White Info BD first whether the account can turn the whitelist off. If it cannot, run a small relay with a fixed egress IP that you own (a VPS or a proxy with a static IP), whitelist that IP, and set `WHITEINFOBD_API_URL` to the relay's HTTPS base URL. The relay forwards `POST /api/v1/messages` with its body and `Authorization` header unchanged. The provider needs no code change for this, and the relay is yours to run and secure.

What this provider does differently:

- **Bangladesh only.** Every recipient must be `+880` followed by ten digits. Any other number raises `invalid_number`, and the check covers the whole `to` list before the first request goes out, so nothing is sent.
- **`SMS_FROM` is required here.** A send with no `from` and no `SMS_FROM` raises `invalid_message`.
- **The JSON `code` decides, not the HTTP status.** `code: 1000` is success. White Info BD does not document which HTTP status comes with an error code, so the provider reads the body for every response.
- **A message can wait for vendor approval.** `code: 1000` means White Info BD accepted and queued the message. The response also carries an `approval` field, and a message can wait for approval by the vendor before it goes out. The provider returns success either way, because the contract has no pending state. Check the White Info BD dashboard when a message is accepted but not delivered.
- **One request per recipient.** The batch form returns one `code` and one `message_id` for the whole list, which hides a partial rejection. The provider sends to each recipient in turn and throws on the first rejection. Recipients before it stay sent. The same Cloudflare subrequest limits as Khudebarta apply, so put a broadcast on the `queue` capability.
- **No error is retryable.** White Info BD publishes no code that proves it did not accept a message, so a timeout (15 seconds per request), a network failure, a 5xx and an unreadable body all raise `provider_error` with `retryable: false`. `providerCode` carries the gateway's `code` on every rejection, so a wrong API key reads `account_error` with `providerCode: "2002"`.

Delivery reports, the balance API, sender listing and scheduled sends are not wired up. `messageId` is the gateway's `message_id` for the first recipient.

### Bulk SMS Dhaka (Bangladesh)

`sms-bulksmsdhaka` sends through [Bulk SMS Dhaka](https://bulksmsdhaka.net/), a Bangladeshi bulk-SMS gateway, with one HTTPS `POST` to `/api/v2/sms/send` per recipient. The API key goes in an `Authorization: Bearer` header, never in the URL: the gateway refuses a key in the URL with `KEY_IN_URL`. It adds no npm dependency and no binding.

Setup:

1. Open a Bulk SMS Dhaka account and get the API key from the dashboard's developer settings. Check it costs nothing with `curl -H "Authorization: Bearer <key>" https://bulksmsdhaka.net/api/v2/balance`.
2. Get a sender id approved for the account, or use `1234` to send non-masking. The gateway rejects an unapproved sender with `SENDER_NOT_APPROVED`.
3. Leave IP whitelisting off for the account. See "IP whitelist" below.
4. Run `saasaloy add sms-bulksmsdhaka`.
5. Put `BULKSMSDHAKA_API_KEY` in `packages/env/.env` for local work (`saasaloy env` prompts for it, `pnpm env:setup` distributes it), and set it with `wrangler secret put` for a deployed Worker.
6. Set `SMS_PROVIDER=bulksmsdhaka` and `SMS_FROM` to the approved sender id, or to `1234` for non-masking.

Leave `BULKSMSDHAKA_API_URL` unset unless you send through a test host or a relay. It is the host only and defaults to `https://bulksmsdhaka.net`; the provider appends `/api/v2/sms/send`. The provider sends the Bearer key to whatever host it names.

#### IP whitelist

Bulk SMS Dhaka can check the caller's IP against a whitelist. For the single-send endpoint this provider uses, the whitelist is optional, so leave it off: a Cloudflare Worker has no fixed outbound IP, and with the whitelist on every send fails with `account_error` and `providerCode: "IP_NOT_ALLOWED"`. If the account must keep the whitelist, run a relay with a fixed egress IP that you own, whitelist that IP, and set `BULKSMSDHAKA_API_URL` to the relay's HTTPS base URL. The relay forwards `POST /api/v2/sms/send` with its body and `Authorization` header unchanged. The vendor's bulk endpoint always needs the whitelist, which is why the provider does not use it.

What this provider does differently:

- **Bangladesh only.** Every recipient must be `+880` followed by ten digits. Any other number raises `invalid_number`, and the check covers the whole `to` list before the first request goes out, so nothing is sent.
- **`SMS_FROM` is required here.** A send with no `from` and no `SMS_FROM` raises `invalid_message`.
- **`success: true` decides.** A response is a success only when its JSON body holds `success: true` and a `data.message_id`, whatever `data.status` holds. A `success: false` body maps by `error.code` whatever the HTTP status, and a page that is not JSON, such as a proxy's HTML, raises `provider_error`.
- **One request per recipient.** The single-send endpoint takes one number. The provider sends to each recipient in turn and throws on the first rejection. Recipients before it stay sent. The same Cloudflare subrequest limits as Khudebarta apply, so put a broadcast on the `queue` capability.
- **Only two codes are retryable.** `RATE_LIMITED` (`rate_limited`) and a JSON `SERVER_ERROR` (`provider_error`) carry `retryable: true`, because the gateway confirms it did not send and charges nothing for an error. Everything else is `retryable: false`, including a timeout (15 seconds per request), a network failure, a bare 5xx and an unreadable body: the endpoint takes no idempotency key, so the message may have gone out. `providerCode` carries the gateway's `error.code` verbatim, so a wrong API key reads `account_error` with `providerCode: "INVALID_API_KEY"`. A response with no readable code carries the HTTP status instead.
- **The flood limit is ten minutes.** The gateway refuses a fourth message to one number within ten minutes with `FLOOD_LIMIT`, raised as `rate_limited` with `retryable: false`, because a retry after a few seconds fails again. An OTP resend button hits this first: tell the person to wait a few minutes rather than retrying.

Delivery reports, the balance API, the bulk and dynamic endpoints, and the gateway's `Retry-After` header are not wired up. `messageId` is the gateway's `message_id` for the first recipient, as a string.

### Growaloy (Bangladesh)

`sms-growaloy` sends through [Growaloy](https://growaloy.com/), a Bangladeshi SMS gateway, with one HTTPS `POST` to `/v1/messages` that carries the whole recipient list. The API key goes in an `Authorization: Bearer` header and the idempotency key in an `Idempotency-Key` header. It adds no npm dependency and no binding. The vendor's own guide for agents is <https://growaloy.com/docs/sms/agent.md>.

Setup:

1. Create a Growaloy organization and finish its verification (KYC). Until Growaloy approves it, every real send fails with `account_error` and `providerCode: "verification_required"`; only a dry run works.
2. Create an API key in the app at Settings > API keys. Give it the `messages:write` scope for sends and the `messages:read` scope for `status()`, and no other: the provider needs no `wallets:read`. A key without `messages:read` still sends, but every delivery check answers `unknown` with `httpStatus: 403`.
3. Check the key costs nothing with a dry run:

   ```sh
   curl -sS https://api.growaloy.com/v1/messages \
     -H "Authorization: Bearer $GROWALOY_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{"to":["+8801712345678"],"body":"test","dryRun":true}'
   ```

   A good key answers with `wouldPassVerification`. A 401 `unauthorized` means a wrong key, and a 403 `forbidden` means the key lacks `messages:write`.
4. Run `saasaloy add sms-growaloy`.
5. Put `GROWALOY_API_KEY` in `packages/env/.env` for local work (`saasaloy env` prompts for it, `pnpm env:setup` distributes it), and set it with `wrangler secret put` for a deployed Worker.
6. Set `SMS_PROVIDER=growaloy`. Keep wallet balance: a send the wallet cannot pay for sends nothing.

Leave `GROWALOY_API_URL` unset unless you send through a test host. It is the host only and defaults to `https://api.growaloy.com`; the provider appends `/v1/messages`. The provider sends the Bearer key to whatever host it names.

What this provider does differently:

- **No sender.** Growaloy picks the route and the sender. The provider ignores `from` and `SMS_FROM`, so `SMS_FROM` can stay set for another installed provider.
- **Every send carries an idempotency key.** Growaloy refuses a real send without one. With no `idempotencyKey` from the caller, the provider sends a random UUID, so the send works, but a retry cannot repeat that key. Pass your own key to make a retry safe; see "Idempotency key" above.
- **The retry rule depends on your key.** A timeout (15 seconds), a network error, a 5xx and an unreadable 2xx or 5xx body are `provider_error` with `retryable: true` only when you passed `idempotencyKey`; without one they are `retryable: false`. A 429 is `rate_limited`, retryable either way, because Growaloy sent and charged nothing. A refused redirect and every 4xx are never retryable.
- **A replay is checked.** A repeated key answers with the first send's messages and charges nothing, and Growaloy does not read the new body or numbers. When the answer's body or recipients differ from the request, the provider throws `invalid_message` naming the key, so a reused key never hides a new message.
- **Opted-out numbers.** Growaloy lists numbers that opted out in `skipped`; they get nothing and cost nothing. When every recipient is skipped, the send raises `opted_out` with `providerCode: "skipped"`. When only some are, the send succeeds and the skipped numbers get nothing.
- **Limits.** At most 1000 recipients per send and a body of at most 1600 characters, counted in code points as Growaloy counts them (an emoji counts as one). Over the recipient cap the provider raises `invalid_message`, over the body cap `message_too_long`, and over 128 characters in the key `invalid_message`, all before any request. Put a larger broadcast on the `queue` capability.
- **One charge per batch.** When the wallet cannot pay for every recipient, Growaloy sends nothing and the provider raises `account_error` with `providerCode: "insufficient_balance"`. After a top-up, the same call with the same key goes through.
- **Bangladesh only.** Every recipient must be `+880` followed by ten digits. Any other number raises `invalid_number` before the request.

`providerCode` carries Growaloy's `error.code` verbatim, or the HTTP status when no code is readable. `messageId` is the `id` of the first message in the answer, and a replay returns the first send's id.

**Delivery status.** `status(messageId)` reads `GET /v1/messages/:id` with the same Bearer key, the same 15-second timeout and the same refused redirect. Growaloy's `status` maps as follows, and lands verbatim in `text`; its `providerStatus` (the upstream gateway's last answer, null until one answers) lands in `providerCode`:

| Growaloy `status` | `SmsDeliveryStatus` |
| --- | --- |
| `queued` | `pending` |
| `sent` | `sent` |
| `delivered` | `delivered`, with `deliveredAt` from Growaloy's `deliveredAt` |
| `failed`, `expired`, `cancelled` | `rejected` |
| any other word | `unknown`, `reason: "undocumented_status"` |

A 404 (an id that does not exist or belongs to another organization), a 401, a 403 and every other non-200 answer `unknown` with `reason: "http_error"` and the `httpStatus`. A network failure, a timeout, a redirect and an unreadable body also answer `unknown`, and an answer about another id answers `unknown` with `reason: "id_mismatch"`. With `GROWALOY_API_KEY` unset, `status()` answers `unknown` with `reason: "not_configured"` and sends nothing.

The message retry endpoint, contacts, campaigns and the wallet balance are not wired up.

## Compliance: what the provider handles and what you owe

This is legal exposure, not a feature gap, so it is spelled out rather than left to be discovered.
The capability's job is to make the outcome legible; almost everything else is yours.

**Handled below you.** STOP, UNSTOP and HELP are handled at the carrier and provider level — a
recipient who replies STOP is added to an opt-out list you don't maintain, and subsequent sends
fail. That surfaces as `SmsError` with `code: "opted_out"`. Treat it as a standing instruction:
never retry it, and stop trying to reach that number until something changes outside your system.

**Yours, and not built here.** All of these need persistence, so they are application concerns and
explicit non-goals of this capability:

- **Consent.** Record who agreed to be texted, when, and to what — before the first message. For
  marketing traffic in the US that is a legal requirement (TCPA), not a nicety.
- **Quiet hours.** Many jurisdictions restrict marketing messages by local time. Local time means
  the *recipient's*, which means you need to know their region.
- **Your own opt-out record.** The provider's list stops sends; it does not tell your product to
  stop trying, stop counting, or stop showing "we texted you".
- **Registration.** US A2P 10DLC and short codes require campaign registration with the carriers.
  No CLI can perform or verify it, exactly as domain onboarding isn't performed for `email`.

**Transactional messages — a verification code, a delivery alert — carry much lighter obligations
than marketing ones.** If you are unsure which one you're sending, you're sending marketing.

## Not proven yet

`sms-bulksmsdhaka` raises `rate_limited`, from the gateway's `RATE_LIMITED` and `FLOOD_LIMIT` codes. Only `RATE_LIMITED` is retryable.

`sms-growaloy` raises `message_too_long` for a body over 1600 characters, and `opted_out` when every recipient is skipped. A live probe on 2026-12-16 showed that Growaloy counts code points (1600 emoji pass, 1601 fail), and the provider counts the same way.

`sms-khudebarta` exercises two contracts that `sms-console` could not. It requires a sender, so it raises `invalid_message` when `from` is missing. It has an account to fail, so `account_error` now has a source: a bad key, an empty balance, an unapproved sender id or a blocked account.

One error code still ships as a *contract*, not as tested behavior, because no installed provider raises it. No shipped vendor publishes an equivalent.

- **`unroutable`**: no shipped provider tells a well-formed number with no route apart from an invalid one.

It is shaped against Twilio's real API rather than guessed at. Treat it as designed but unexercised: if you write a provider and it fits badly, say so rather than working around it.

## Writing a custom provider in your own project

You don't need a registry module to add a provider — a file and a line will do. Implement
`SmsProvider` in `packages/sms/src/providers/<name>.ts`.

**Read this before you write the `catch` block.** `retryable` works differently here than it does
in `@repo/email`, and it is the one thing a provider copied from that skill gets wrong:

- Email's worked provider returns `retryable: true` on a request timeout, because the request may
  never have left and a duplicate email is a minor annoyance.
- **The same timeout on SMS may already have been accepted and billed.** A retry buzzes the
  person's phone a second time, charges you twice, and — for a one-time code — issues a second code
  that invalidates the one they are already typing. Most vendors, Twilio's message-create
  included, take no idempotency key, so the caller can't make the retry safe either.
- So: **an ambiguous failure is `retryable: false`, and a timeout is explicitly non-retryable.**
  `retryable: true` is only for failures where the provider positively confirmed it did **not**
  accept the message — a 429, or a 5xx.
- **One exception (ADR 0078).** When your vendor deduplicates on a key, and you sent the caller's own
  `idempotencyKey` to it, an ambiguous failure (a timeout, a network error, a 5xx, an unreadable
  body) may be `retryable: true`: a retry with the same key returns the first send. A key your
  provider made up itself does not count, because the caller's retry cannot repeat it.
- **The core enforces this.** `SmsError` accepts `retryable: true` on `rate_limited` and
  `provider_error` only, and silently drops it on any other code. It does not throw: replacing your
  real failure with a second error about the error constructor would be worse. Don't rely on the
  coercion — set it correctly, and know that it's there.

```ts
import { SmsError } from "../provider";
import type { ResolvedSmsMessage, SmsEnv, SmsProvider, SmsResult } from "../provider";

export function twilio(): SmsProvider {
  return {
    name: "twilio", // the value SMS_PROVIDER must hold
    async send(env: SmsEnv, message: ResolvedSmsMessage): Promise<SmsResult> {
      // This provider sends from a number, so it needs one. That check belongs here and
      // not in the core: a provider routing through a messaging service wouldn't want it.
      if (!message.from) {
        throw new SmsError("invalid_message", "twilio: set SMS_FROM, or pass `from`.");
      }

      const accountSid = String(env.TWILIO_ACCOUNT_SID ?? "");

      // One recipient per request: this API takes a single `To`, so send one request per
      // entry in `message.to`. The loop is sequential and a failure stops it, which is a
      // partial-failure policy you must own: recipients before the failure already have
      // the message, recipients after it don't, and the thrown `SmsError` names neither.
      // If your project fans out to many recipients, decide here what that state means.
      let sid = "";
      for (const to of message.to) {
        let response: Response;
        try {
          response = await fetch(
            `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
            {
              method: "POST",
              headers: {
                "content-type": "application/x-www-form-urlencoded",
                authorization: `Basic ${btoa(`${accountSid}:${String(env.TWILIO_AUTH_TOKEN ?? "")}`)}`,
              },
              body: new URLSearchParams({
                To: to,
                From: message.from,
                Body: message.body,
              }),
              // Bound the call. Without this a hung provider holds the Worker's response
              // open until the platform kills it, and the caller gets no `SmsError` at all.
              signal: AbortSignal.timeout(10_000),
            },
          );
        } catch (cause) {
          // The request never completed — a timeout, DNS, TLS, a dropped connection. NOT
          // retryable, unlike the email equivalent: the message may already have been
          // accepted, and a second send is a second charge and a second buzz.
          throw new SmsError("provider_error", "twilio: request failed or timed out", {
            retryable: false,
            cause,
          });
        }

        const body = (await response.json().catch(() => ({}))) as { sid?: string; code?: number };

        if (!response.ok) {
          throw new SmsError("provider_error", `twilio: ${response.status}`, {
            // Confirmed non-acceptance: safe to retry.
            retryable: response.status === 429 || response.status >= 500,
            providerCode: body.code === undefined ? String(response.status) : String(body.code),
          });
        }

        // Don't take the cast's word for it — `SmsResult.messageId` is a string, and
        // returning `undefined` here would break that contract silently.
        if (!body.sid) throw new SmsError("provider_error", "twilio: response carried no sid");
        sid = body.sid;
      }

      // `SmsResult` carries one id; for a multi-recipient send this is the last one.
      return { messageId: sid };
    },
  };
}
```

Then register it by hand in `src/index.ts`:

```ts
// Add the import; `defineSms` is already imported at the top of this file.
import { twilio } from "./providers/twilio";

// Then add the call after the spread of the generated rows.
export const sms = defineSms({ providers: [...smsProviders, twilio()] });
```

Contract notes:

- The core hands you a **resolved** message: `to` normalized to an array and validated as E.164,
  `from` resolved from `SMS_FROM` (still possibly `undefined`), `estimatedSegments` attached. Don't
  re-implement any of that, and don't re-validate `to`.
- Map vendor failures onto the codes a provider may raise — `invalid_number`, `unroutable`,
  `opted_out`, `account_error`, `rate_limited`, `message_too_long`, `provider_error` — and keep the
  vendor's own code in `providerCode`. (`invalid_message` is the core's, for a message that never
  reached you; raise it yourself only for a precondition of *your* provider, like the missing
  sender above.) Map only codes you've actually seen; let the rest fall through to `provider_error`.
- **Sender-not-owned, empty balance and missing geo permission are all `account_error`.** They read
  like three different problems and they aren't: no request handler branches between them, they are
  all pages for an operator, and `providerCode` keeps the distinction for whoever fixes it.
- The core is a backstop, not a substitute. Anything that escapes your `send()` without being an
  `SmsError` is wrapped as `provider_error` / `retryable: false`, with the original kept in `cause`.
- Never retry, sleep, or queue inside `send()`. The caller decides.
- `status(env, messageId)` is optional. Add it only when the vendor has a lookup by the id your
  `send()` returned. Map the vendor's words onto `SmsDeliveryStatus`, keep the vendor's word in
  `text`, and answer `unknown` with a `reason` for every failure: never throw from it. Count an
  answer only when it names the id you asked about. See `providers/growaloy.ts`.
- Read secrets off the `env` you're handed. `process.env` does not exist on Workers.
- Any npm dependency belongs in `packages/sms/package.json`, not in another workspace — only this
  package touches provider SDKs (ADR 0020). A REST call over `fetch` needs none at all, which is
  how every provider so far avoids the question.

## The message log: `sms_messages`

With `database` installed, `sms` also ships an SMS log: the `sms_messages` table (`packages/db/src/schema/sms-messages.ts`, one file per driver), its queries in `packages/db/src/repositories/sms-messages.ts`, and a seed slice with one sent row and one failed row. `packages/sms` itself still has no database dependency. `createSms(env).send()` writes nothing, so a caller that wants a send on the record calls `logSms()` after the send, on success and on failure.

The columns are `id`, `user_id`, `purpose`, `to_phone`, `template`, `provider`, `provider_ref`, `status` (`sent` or `failed`), `error` and `created_at`. **The body is never stored**, because it can hold a one-time code. `template` names the template the body came from. `purpose` is free text that the caller names, such as `sign_up` or `password_reset`. `user_id` is plain nullable text with no foreign key: `sms` does not depend on `auth`, and a code can go to a number with no account yet.

```ts
import { createSms } from "@repo/sms";
import { verificationCode } from "@repo/sms/templates/verification-code";
import { logSms } from "@repo/db/repositories/sms-messages";

const texts = createSms(c.env);
const entry = { purpose: "sign_up", toPhone: phone, template: "verification-code", provider: texts.provider };
try {
  const { messageId } = await texts.send({ to: phone, ...verificationCode({ code, appName: "Acme" }) });
  await logSms(db, { ...entry, status: "sent", providerRef: messageId });
} catch (error) {
  await logSms(db, { ...entry, status: "failed", error: error instanceof Error ? error.message : String(error) });
  throw error;
}
```

`countSmsSince(db, { toPhone, purpose, since })` counts the rows for one number since a moment. `purpose` takes one string or an array, so two purposes can share one budget. A failed send counts too, so a provider outage does not turn into unlimited retries. The index `sms_messages_to_phone_purpose_created_at_idx` covers the query. This is how a send limit over a long window works: the `ratelimit` module cannot hold an hour-long window on `kv-cloudflare`, and a row count needs no extra store.

```ts
const lastHour = await countSmsSince(db, { toPhone: phone, purpose: ["sign_up", "password_reset"], since: new Date(Date.now() - 3_600_000) });
if (lastHour >= 5) return c.json({ error: { code: "rate_limited", message: "Too many codes" } }, 429);
```

Inside `withAuthScope` (an `authGuards` middleware, or a route that opened the scope), pass `authDb` from `@repo/auth/server` as `db`. Anywhere else, use `withDb(c, (db) => ...)` from `@repo/db/client`.

`maskCodes(text)` from `@repo/sms/mask-codes` replaces every standalone run of 4 to 8 digits with bullets of the same length. Run it over any provider error text before you show it to a person. An E.164 number and a hyphenated reference such as `INV-2026-000001` stay as they are.

### The admin SMS screen

With `admin` and `database` installed, `sms` adds an **SMS** row to the admin nav (group Messaging) and the screen `apps/admin/src/routes/sms.tsx`. It lists the log newest first, 50 rows a page, with All, Sent and Failed chips and a detail panel. It is read only. The api half is `GET /admin/sms` in `apps/api/src/routes/admin-sms.ts`, mounted by an `api.routes` row. It takes `?page=` (from 1) and `?status=sent|failed`, answers 401 or 403 without an admin session, and passes every `error` through `maskCodes()`. A row shows `user_id` as text: the screen does not join `users`.

### Prove it with the contract suite

A project with testing on has `packages/sms/src/testing/contract.ts`, the cases every `sms` provider passes. Call it from a test file beside your provider:

```ts
// packages/sms/src/providers/mine.contract.test.ts
import { smsContract } from "../testing/contract";
import { mine } from "./mine";

smsContract("mine", () => mine(), {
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

`accepted` is the reply your vendor gives to a request it takes, copied from its docs. The suite answers every request with it, so nothing reaches the vendor. Add the failures you know to `failures`, each with the status and body and the code it maps to. A provider on a binding leaves `http` out and passes the binding in `env`.

The cases under "in the Workers runtime" run your file in `workerd` through `@repo/workers-testing`. They catch what Node hides: Workers throw on `redirect: "error"`, and they follow a 3xx to another host with your credentials unless you set `redirect: "manual"` and refuse the 3xx. `make` is copied into the Worker, so it may use its argument and nothing else from your file.

`liveKeys` names the env keys that reach the real vendor. That one case sends and pays for a real message, and it runs only when each key, `CONTRACT_SMS_FROM` and `CONTRACT_SMS_TO` are set in the shell. With testing off, run `saasaloy testing tests-after` to get the file.

## Removal

Remove the providers first. `sms-console`, `sms-khudebarta`, `sms-whiteinfobd`, `sms-bulksmsdhaka` and `sms-growaloy` depend on `sms`, so `remove sms` refuses while any of them is installed. `--force` overrides the refusal, and it leaves the provider broken.

`saasaloy remove sms-<provider>` deletes the provider file, and the render without the module drops its row from `providers.generated.ts`.

`saasaloy remove sms` then deletes the `packages/sms` workspace (`index.ts`, `define.ts`, `provider.ts`, `segments.ts`, `mask-codes.ts`, `templates/verification-code.ts`, `env-preset.ts`) and drops the `api.envPresets` row that adds the sms preset to `apps/api/src/env.generated.ts`. The same run takes the `@repo/sms` line out of `apps/api/package.json`, because the render without the module has no such line. Run `pnpm install` afterwards. A file you edited by hand since `add` stays on disk, untracked, with one line in the report. `remove` does not edit `packages/env/.env`, so delete the `SMS_PROVIDER`, `SMS_FROM` and any provider secret such as `KHUDEBARTA_API_KEY`, `WHITEINFOBD_API_KEY`, `BULKSMSDHAKA_API_KEY` or `GROWALOY_API_KEY` lines by hand.

The `sms_messages` table, its repository and seed slice, and the admin screen leave with `sms`. The deployed table survives: run `pnpm --filter @repo/db db:generate` and review the drop migration before you apply it.

Every route or job that imports `@repo/sms` stops compiling. Search for the import before you remove, and delete or replace each call site.

## Failure modes

- `SMS_PROVIDER is not set.` thrown by `createSms(env)`. The key is required even with one provider installed. Set it in `packages/env/.env` and run `pnpm env:setup`.
- `SMS_PROVIDER is "<x>", which is not registered.` The value names a provider that is not installed. Fix the value or `saasaloy add sms-<x>`.
- `SmsError("invalid_message")` with `"<number>" is not an E.164 number.` Write the number as `+` and digits, for example `+8801712345678`.
- `SmsError("invalid_message")` with `No recipients`. The `to` array is empty. Check the caller.
- `SmsError("provider_error")` before any request, from `sms-khudebarta`. `KHUDEBARTA_API_KEY` is unset. Set it in `packages/env/.env` and run `pnpm env:setup`, or use `wrangler secret put` for a deployed Worker.
- `SmsError("account_error")` with `providerCode` `"-66"`. The Khudebarta key is set but wrong. Replace it.
- `SmsError("provider_error")` before any request, from `sms-whiteinfobd`. `WHITEINFOBD_API_KEY` is unset. Set it in `packages/env/.env` and run `pnpm env:setup`, or use `wrangler secret put` for a deployed Worker.
- `SmsError("account_error")` with `providerCode` `"2002"`. The White Info BD key is set but invalid or expired. Replace it.
- `SmsError("account_error")` with `providerCode` `"2003"`. White Info BD rejected the caller's IP. Whitelist it, or route through a fixed-IP relay as "Fixed egress IP" describes. Expect this on a deployed Worker when the account keeps its whitelist.
- `SmsError("provider_error")` before any request, from `sms-bulksmsdhaka`. `BULKSMSDHAKA_API_KEY` is unset. Set it in `packages/env/.env` and run `pnpm env:setup`, or use `wrangler secret put` for a deployed Worker.
- `SmsError("account_error")` with `providerCode` `"INVALID_API_KEY"`. The Bulk SMS Dhaka key is set but matches no account. Replace it.
- `SmsError("account_error")` with `providerCode` `"IP_NOT_ALLOWED"`. The Bulk SMS Dhaka account has IP whitelisting on, and the caller's IP is not listed. Turn the whitelist off, or route through a fixed-IP relay as "IP whitelist" describes.
- `SmsError("account_error")` with `providerCode` `"SENDER_NOT_APPROVED"`. `SMS_FROM` names a sender id Bulk SMS Dhaka has not approved for the account. Wait for the approval, or set `SMS_FROM=1234` to send non-masking.
- `SmsError("rate_limited")` with `providerCode` `"FLOOD_LIMIT"` and `retryable: false`. The number got three messages from the account in the last ten minutes. Tell the person to wait; a retry now fails again.
- `SmsError("provider_error")` before any request, from `sms-growaloy`. `GROWALOY_API_KEY` is unset. Set it in `packages/env/.env` and run `pnpm env:setup`, or use `wrangler secret put` for a deployed Worker.
- `SmsError("account_error")` with `providerCode` `"unauthorized"`. The Growaloy key is wrong, expired or deleted. Create a new one at Settings > API keys.
- `SmsError("account_error")` with `providerCode` `"forbidden"`. The Growaloy key lacks the `messages:write` scope. Create a key with that scope.
- `SmsError("account_error")` with `providerCode` `"insufficient_balance"`. The Growaloy wallet cannot pay for the whole batch, so nothing was sent. Top up, then send again with the same key.
- `SmsError("account_error")` with `providerCode` `"verification_required"`. Growaloy has not approved the organization's verification (KYC) yet. Only a dry run works until it does.
- `SmsError("invalid_message")` with `idempotency key <key> was used for a different message`, from `sms-growaloy`. The caller reused a key for a new body or new numbers. Make a new key for every new message.
- `SmsError("provider_error")` with `<provider>: send failed`. The provider threw a raw error. The core wraps it with `retryable: false`, because the gateway may already have accepted and billed the message. Do not retry it blindly.
- `retryable` is true only for codes in the core's retryable set. A provider cannot mark any other code retryable. Branch on `code`, never on the message.

## Boundaries to honor

- **`export const sms = defineSms({ providers: [...smsProviders] })` keeps its spread.** `smsProviders` comes from `./providers.generated.ts`, which the CLI writes from every `sms.providers` row on every run. A provider of your own goes after the spread, never in the generated file: the CLI overwrites it, and `saasaloy update` refuses when it was edited.
- **Only `packages/sms` talks to a provider's SDK or endpoint.** Everything else imports
  `@repo/sms` (ADR 0020).
- **`SMS_PROVIDER` never gets a default**, in code or in an example.
- **No retry inside the package.** A caller retries only on `retryable`, and on an ambiguous
  failure only with the same `idempotencyKey` it sent the first time (ADR 0078).
- **Never truncate a body to fit a segment.** Measure it, tell someone, and send what you were
  given.
- **Templates stay plain functions** returning `{ body }` — no rendering framework, and no
  `render.ts`.

## Next

Run `saasaloy-api` to send a message from a route.
