---
title: The Resend email provider can send from a Worker
---

**A project that sends email through `email-resend` from a Worker must take this update.** Without it, every send fails.

## What was wrong

`packages/email/src/providers/resend.ts` passed `redirect: "error"` to `fetch`. Workers refuse that value: the call throws `TypeError: Invalid redirect value` before a request leaves. The provider then reported `EmailError("provider_error")` with `resend: request failed` and `retryable: true`, so a caller could retry forever and send nothing. Node accepts the value, so a unit test did not show the fault.

## What update does

The provider passes `redirect: "manual"` and refuses a 3xx answer itself. A redirect throws `provider_error` with `resend: refused redirect (HTTP <status>)`, not retryable, and `providerCode` holds the status. The credential never goes to the host that the redirect names.

## What update merges

- `packages/email/src/providers/resend.ts`, if you edited it. If you already changed `redirect` to `"manual"`, keep one copy of the 3xx check.

## What you do

Deploy the api Worker after the update. Mail that failed before the update did not go out, and nothing sends it again. If you set the `fetch_redirect_error` compatibility flag only for this provider, you can remove it.

## Verify

```sh
grep -c 'redirect: "manual"' packages/email/src/providers/resend.ts
```

The count is 1. Then send one email from the deployed Worker, such as a password reset, and check that it arrives.
