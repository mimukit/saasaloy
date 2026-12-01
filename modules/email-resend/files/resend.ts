import { EmailError } from "../provider";
import type {
  EmailEnv,
  EmailErrorCode,
  EmailProvider,
  EmailResult,
  ResolvedEmailMessage,
} from "../provider";

// Resend over plain `fetch` rather than its SDK, so packages/email keeps zero runtime
// dependencies (ADR 0020). A retry can double-send: no `Idempotency-Key` goes out, because the
// contract carries none (issue #110), and a request can fail after Resend accepted it.

const API_URL = "https://api.resend.com/emails";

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
          },
          body: JSON.stringify(payload),
          // Following a redirect would replay the `authorization` header at another host.
          redirect: "error",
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

      const body = await readJson(response);

      if (!response.ok) {
        throw normalize(response.status, body);
      }

      const messageId = readField(body, "id");
      if (!messageId) {
        // The mail may have gone out, so report the unreadable 2xx rather than invent an id.
        throw new EmailError(
          "provider_error",
          "resend: send succeeded but the response carried no message id"
        );
      }

      return { messageId };
    },
  };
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
