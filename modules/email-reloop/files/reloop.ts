import { EmailError } from "../provider";
import type {
  EmailEnv,
  EmailErrorCode,
  EmailProvider,
  EmailResult,
  ResolvedEmailMessage,
} from "../provider";

// Reloop, reached over plain HTTP: `POST /api/mail/v1/send` with the project's API key in
// `x-api-key`. No SDK and no Workers binding, so this provider adds no npm dependency and
// packages/email stays at zero runtime dependencies (ADR 0020).
//
// Two env vars, both read off the `env` the core hands in (`process.env` does not exist on
// Workers): `RELOOP_API_KEY` (required, the `rl_` key) and `RELOOP_API_URL` (optional, the
// origin of a self-hosted Reloop instance).
//
// Two things about Reloop that this file cannot hide from you:
//
// 1. **`reply_to` must sit on the `from` domain or a parent of it.** Reloop rejects any other
//    reply address, so a `replyTo` on a foreign domain fails the send.
// 2. **A retry is safe only with the caller's `idempotencyKey`.** The request can fail after
//    Reloop accepted it. Reloop answers a repeated key and body with the first response for as
//    long as the email log exists, and sends nothing. Without a key, a retry can double-send.
//    https://reloop.sh/docs/api/idempotency

const DEFAULT_API_URL = "https://reloop.sh";

/** Reloop's documented cap for the send endpoint. Its other endpoints stop at 255. */
const MAX_KEY_LENGTH = 500;
const PRINTABLE_ASCII = /^[\u0020-\u007E]+$/;

/**
 * Status decides first, because it is the one field always present; a Reloop `code` listed here
 * then refines it. An unlisted code keeps the status mapping, and an unknown status is
 * `provider_error` / `retryable: false`, because a wrong retry means duplicate mail.
 */
const ERROR_CODES: Record<
  string,
  { code: EmailErrorCode; retryable: boolean }
> = {
  // Quota exhaustion: a resend in the same billing window fails again.
  payment_required: { code: "rate_limited", retryable: false },
  payload_too_large: { code: "too_large", retryable: false },
  rate_limited: { code: "rate_limited", retryable: true },
  invalid_idempotency_key: { code: "invalid_message", retryable: false },
  // The key names an earlier message with another body, so the caller has to change one.
  idempotency_key_reused: { code: "invalid_message", retryable: false },
  // The first request still runs, and a later retry gets its response.
  idempotency_in_progress: { code: "provider_error", retryable: true },
};

interface ReloopPayload {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
  reply_to?: string;
}

export function reloop(): EmailProvider {
  return {
    name: "reloop",

    async send(
      env: EmailEnv,
      message: ResolvedEmailMessage
    ): Promise<EmailResult> {
      const apiKey =
        typeof env.RELOOP_API_KEY === "string" ? env.RELOOP_API_KEY : "";
      if (!apiKey) {
        throw new EmailError(
          "provider_error",
          "No `RELOOP_API_KEY` on this Worker's env. Set it in packages/env/.env, run pnpm env:setup for local " +
            "development and with `wrangler secret put RELOOP_API_KEY` for a deployed Worker."
        );
      }

      const { idempotencyKey } = message;
      if (idempotencyKey !== undefined) {
        checkKey(idempotencyKey);
      }

      const baseUrl = validateBaseUrl(
        typeof env.RELOOP_API_URL === "string" && env.RELOOP_API_URL
          ? env.RELOOP_API_URL
          : DEFAULT_API_URL
      );

      const payload: ReloopPayload = {
        from: message.from,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
      };

      let response: Response;
      try {
        response = await fetch(
          `${baseUrl.replace(/\/+$/, "")}/api/mail/v1/send`,
          {
            method: "POST",
            headers: {
              "x-api-key": apiKey,
              "content-type": "application/json",
              ...(idempotencyKey === undefined
                ? {}
                : { "idempotency-key": idempotencyKey }),
            },
            body: JSON.stringify(payload),
            // Following a redirect would replay `x-api-key` at whatever host it names.
            // Workers throw on `redirect: "error"`, so ask for the raw 3xx and refuse it below.
            redirect: "manual",
            // Without a bound, a hung provider holds the Worker's response open until the
            // platform kills it, and the caller gets no `EmailError` at all.
            signal: AbortSignal.timeout(10_000),
          }
        );
      } catch (error) {
        const timedOut =
          error instanceof DOMException && error.name === "TimeoutError";
        throw new EmailError(
          "provider_error",
          timedOut ? "reloop: request timed out" : "reloop: request failed",
          { cause: error, retryable: true }
        );
      }

      if (response.status >= 300 && response.status < 400) {
        // A configuration fault, not a blip: the same URL redirects again.
        throw new EmailError(
          "provider_error",
          `reloop: refused redirect (HTTP ${response.status})`,
          { providerCode: String(response.status), retryable: false }
        );
      }

      const body = await readJson(response);

      if (!response.ok) {
        throw normalize(response.status, body);
      }

      // `id` is the email log id that Reloop's logs and resend endpoints take. The response's
      // `messageId` is the SMTP header value, which no endpoint looks up.
      const id = (body as { id?: unknown } | undefined)?.id;
      if (typeof id !== "string" || !id) {
        // The mail may have gone out, so claim no id. Only a caller's key makes a retry safe:
        // Reloop then replays the first response.
        throw new EmailError(
          "provider_error",
          "reloop: send succeeded but the response carried no id",
          { retryable: idempotencyKey !== undefined }
        );
      }

      return { messageId: id };
    },
  };
}

/**
 * The request carries the API key, so the destination must use HTTPS, or plain HTTP to loopback
 * only (a self-hosted Reloop under `wrangler dev`).
 */
function validateBaseUrl(baseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch (error) {
    throw new EmailError(
      "provider_error",
      `reloop: \`RELOOP_API_URL\` is not a valid URL: ${baseUrl}`,
      { cause: error }
    );
  }
  const loopback =
    parsed.hostname === "localhost" ||
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname === "[::1]";
  if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && loopback)
  ) {
    throw new EmailError(
      "provider_error",
      "reloop: `RELOOP_API_URL` must use HTTPS (plain HTTP is allowed for localhost only) — " +
        "the request carries `RELOOP_API_KEY`, and cleartext would expose it"
    );
  }
  return baseUrl;
}

/**
 * Refused here because `fetch` throws on a header value it cannot encode, and that throw would
 * read as a retryable network failure.
 */
function checkKey(key: string): void {
  if (key.length > MAX_KEY_LENGTH || !PRINTABLE_ASCII.test(key)) {
    throw new EmailError(
      "invalid_message",
      `reloop: the idempotency key must hold 1 to ${MAX_KEY_LENGTH} printable ASCII characters.`
    );
  }
}

/** Tolerates a non-JSON body, such as an HTML error page or an empty 502. */
async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function normalize(status: number, body: unknown): EmailError {
  const error = readError(body);
  const providerCode =
    typeof error.code === "string" && error.code ? error.code : undefined;
  const mapped = providerCode ? ERROR_CODES[providerCode] : undefined;
  const fromStatus = mapStatus(status);
  const detail = readDetail(error) ?? `HTTP ${status}`;

  return new EmailError(mapped?.code ?? fromStatus.code, `reloop: ${detail}`, {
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
  if (status === 402) {
    return { code: "rate_limited", retryable: false };
  }
  if (status === 413) {
    return { code: "too_large", retryable: false };
  }
  if (status >= 500) {
    return { code: "provider_error", retryable: true };
  }
  return { code: "provider_error", retryable: false };
}

interface ReloopError {
  code?: unknown;
  message?: unknown;
  errors?: unknown;
}

/** Reads the documented flat body, or the same fields nested under `error`. */
function readError(body: unknown): ReloopError {
  if (typeof body !== "object" || body === null) {
    return {};
  }
  const { error } = body as { error?: unknown };
  if (typeof error === "object" && error !== null) {
    return error as ReloopError;
  }
  return body as ReloopError;
}

/** Keeps the per-field detail of a `validation_error`, which names what Reloop rejected. */
function readDetail(error: ReloopError): string | undefined {
  const parts: string[] = [];
  if (typeof error.message === "string" && error.message) {
    parts.push(error.message);
  }
  if (Array.isArray(error.errors)) {
    const fields = error.errors
      .map(describeField)
      .filter((entry): entry is string => Boolean(entry));
    if (fields.length > 0) {
      parts.push(fields.join("; "));
    }
  }
  return parts.length > 0 ? parts.join(" — ") : undefined;
}

function describeField(entry: unknown): string | undefined {
  if (typeof entry === "string") {
    return entry;
  }
  if (typeof entry !== "object" || entry === null) {
    return undefined;
  }
  const { message, path } = entry as { message?: unknown; path?: unknown };
  if (typeof message !== "string") {
    return undefined;
  }
  const field = Array.isArray(path) ? path.join(".") : path;
  return typeof field === "string" && field ? `${field}: ${message}` : message;
}
