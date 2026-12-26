import { EmailError } from "../provider";
import type {
  EmailEnv,
  EmailErrorCode,
  EmailProvider,
  EmailResult,
  ResolvedEmailMessage,
} from "../provider";

// Resend over plain `fetch` rather than its SDK, so packages/email keeps zero runtime
// dependencies (ADR 0020).
//
// A request can fail after Resend accepted it. With the caller's `idempotencyKey` a retry is safe:
// Resend answers a repeated key and payload with the first response for 24 hours, and sends
// nothing. Without a key, a retry can double-send.
// https://resend.com/docs/dashboard/emails/idempotency-keys

const API_URL = "https://api.resend.com/emails";

/** Resend's documented cap. */
const MAX_KEY_LENGTH = 256;
const PRINTABLE_ASCII = /^[\u0020-\u007E]+$/;

/**
 * Resend's codes, from its errors page. A code listed here wins over the status; anything
 * unlisted falls through to `mapStatus`. Quota exhaustion is not retryable, because a resend in
 * the same window fails again.
 */
const ERROR_CODES: Record<
  string,
  { code: EmailErrorCode; retryable: boolean }
> = {
  rate_limit_exceeded: { code: "rate_limited", retryable: true },
  daily_quota_exceeded: { code: "rate_limited", retryable: false },
  monthly_quota_exceeded: { code: "rate_limited", retryable: false },
  missing_api_key: { code: "provider_error", retryable: false },
  restricted_api_key: { code: "provider_error", retryable: false },
  suspended_api_key: { code: "provider_error", retryable: false },
  validation_error: { code: "provider_error", retryable: false },
  missing_required_field: { code: "provider_error", retryable: false },
  invalid_idempotency_key: { code: "invalid_message", retryable: false },
  // The key names an earlier message with another payload, so the caller has to change one.
  invalid_idempotent_request: { code: "invalid_message", retryable: false },
  // The first request still runs, and a later retry gets its response.
  concurrent_idempotent_requests: { code: "provider_error", retryable: true },
  application_error: { code: "provider_error", retryable: true },
  service_unavailable: { code: "provider_error", retryable: true },
};

interface ResendPayload {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
  reply_to?: string;
}

export function resend(): EmailProvider {
  return {
    name: "resend",

    async send(
      env: EmailEnv,
      message: ResolvedEmailMessage
    ): Promise<EmailResult> {
      const apiKey =
        typeof env.RESEND_API_KEY === "string" ? env.RESEND_API_KEY : "";
      if (!apiKey) {
        throw new EmailError(
          "provider_error",
          "No `RESEND_API_KEY` on this Worker's env. Set it in packages/env/.env, run pnpm env:setup for local " +
            "development and with `wrangler secret put RESEND_API_KEY` for a deployed Worker."
        );
      }

      const { idempotencyKey } = message;
      if (idempotencyKey !== undefined) {
        checkKey(idempotencyKey);
      }

      const payload: ResendPayload = {
        from: message.from,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
      };

      let response: Response;
      try {
        response = await fetch(API_URL, {
          method: "POST",
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
            ...(idempotencyKey === undefined
              ? {}
              : { "idempotency-key": idempotencyKey }),
          },
          body: JSON.stringify(payload),
          // Following a redirect would replay the `authorization` header at another host.
          // Workers throw on `redirect: "error"`, so ask for the raw 3xx and refuse it below.
          redirect: "manual",
          // Without a bound, a hung request holds the Worker's response open and the caller
          // gets no `EmailError` at all.
          signal: AbortSignal.timeout(10_000),
        });
      } catch (error) {
        const timedOut =
          error instanceof DOMException && error.name === "TimeoutError";
        throw new EmailError(
          "provider_error",
          timedOut ? "resend: request timed out" : "resend: request failed",
          { cause: error, retryable: true }
        );
      }

      if (response.status >= 300 && response.status < 400) {
        // A configuration fault, not a blip: the same URL redirects again.
        throw new EmailError(
          "provider_error",
          `resend: refused redirect (HTTP ${response.status})`,
          { providerCode: String(response.status), retryable: false }
        );
      }

      const body = await readJson(response);

      if (!response.ok) {
        throw normalize(response.status, body);
      }

      const messageId = readField(body, "id");
      if (!messageId) {
        // The mail may have gone out, so report the unreadable 2xx rather than invent an id.
        throw new EmailError(
          "provider_error",
          "resend: send succeeded but the response carried no message id",
          // Only a caller's key makes the retry safe: Resend then replays the first response.
          { retryable: idempotencyKey !== undefined }
        );
      }

      return { messageId };
    },
  };
}

/**
 * Refused here because `fetch` throws on a header value it cannot encode, and that throw would
 * read as a retryable network failure.
 */
function checkKey(key: string): void {
  if (key.length > MAX_KEY_LENGTH || !PRINTABLE_ASCII.test(key)) {
    throw new EmailError(
      "invalid_message",
      `resend: the idempotency key must hold 1 to ${MAX_KEY_LENGTH} printable ASCII characters.`
    );
  }
}

/** Tolerates a non-JSON body, such as an HTML error page from a proxy. */
async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function readField(body: unknown, key: string): string | undefined {
  if (typeof body !== "object" || body === null) {
    return undefined;
  }
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" && value ? value : undefined;
}

function normalize(status: number, body: unknown): EmailError {
  // Resend's error body is `{ statusCode, name, message }`; `name` holds the code.
  const providerCode = readField(body, "name");
  const mapped = providerCode ? ERROR_CODES[providerCode] : undefined;
  const fromStatus = mapStatus(status);
  const detail = readField(body, "message") ?? `HTTP ${status}`;

  return new EmailError(mapped?.code ?? fromStatus.code, `resend: ${detail}`, {
    providerCode: providerCode ?? String(status),
    retryable: mapped?.retryable ?? fromStatus.retryable,
  });
}

function mapStatus(status: number): {
  code: EmailErrorCode;
  retryable: boolean;
} {
  if (status === 429) {
    return { code: "rate_limited", retryable: true };
  }
  if (status === 413) {
    return { code: "too_large", retryable: false };
  }
  if (status >= 500) {
    return { code: "provider_error", retryable: true };
  }
  return { code: "provider_error", retryable: false };
}
