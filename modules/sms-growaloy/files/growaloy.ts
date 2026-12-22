import { SmsError } from "../provider";
import type {
  ResolvedSmsMessage,
  SmsDeliveryReport,
  SmsDeliveryStatus,
  SmsEnv,
  SmsErrorCode,
  SmsProvider,
  SmsResult,
} from "../provider";

// Growaloy, a Bangladeshi SMS gateway, reached over HTTPS: `POST <base>/v1/messages` with a JSON
// body and a Bearer key. No SDK and no Workers binding, so this provider adds no npm dependency
// and packages/sms stays at zero runtime dependencies (ADR 0020).
//
// Four things about this gateway that break a provider copied from `sms-bulksmsdhaka`:
//
// 1. **Every real send needs an idempotency key.** A send without one answers 400. With no
//    caller key the provider makes a UUID, so the send works, but a caller cannot repeat that
//    key, so ambiguous failures stay not retryable. With a caller key they are retryable,
//    because Growaloy answers a repeated key with the first send and charges nothing (ADR 0078).
// 2. **A replay ignores the new body and numbers.** A reused key answers 200 with the first
//    send's messages. The provider compares the answer with the request, so a caller that reuses
//    a key for a new message gets an error, not a silent success with nothing sent.
// 3. **One request carries the whole list.** The batch is one charge: when the wallet cannot pay
//    for all of it, nothing is sent.
// 4. **No sender field.** Growaloy picks the sender, so `from` and `SMS_FROM` are ignored.
//
// Bangladesh only. International traffic belongs to another provider, so a recipient outside
// `+880` is refused before anything is sent.
//
// `status()` reads `GET <base>/v1/messages/:id`, which needs the `messages:read` scope on the
// same key (ADR 0079). It answers and never throws, like every delivery check.

const DEFAULT_API_URL = "https://api.growaloy.com";

/** Bounds one request. */
const REQUEST_TIMEOUT_MS = 15_000;

/** Growaloy's documented caps on one `POST /v1/messages`. */
const MAX_RECIPIENTS = 1000;
const MAX_KEY_LENGTH = 128;
/**
 * Counted in code points, as Growaloy counts it: a live probe on 2026-12-16 took 1600 emoji
 * (3200 UTF-16 units) and refused 1601. `body.length` would refuse valid emoji bodies.
 */
const MAX_BODY_LENGTH = 1600;

const BANGLADESH_PREFIX = "+880";

/**
 * `+880` and the ten national digits of a Bangladeshi mobile number.
 *
 * The api request boundary has its own half, `bangladeshMobile` in
 * `modules/validators/files/src/phone.ts`. The two cannot share a constant, because
 * `packages/sms` takes no runtime dependency (ADR 0020). Change one and read the other.
 */
const BANGLADESH_NUMBER = /^\+880\d{10}$/;

/** Codes that mean an operator must act on the account before any send goes through. */
const ACCOUNT_CODES: ReadonlySet<string> = new Set([
  "unauthorized",
  "insufficient_balance",
  "forbidden",
  "verification_required",
]);

interface GrowaloyMessage {
  id?: unknown;
  to?: unknown;
  body?: unknown;
}

interface GrowaloyResponse {
  messages?: unknown;
  replayed?: unknown;
  skipped?: unknown;
  error?: { code?: unknown; message?: unknown };
}

export function growaloy(): SmsProvider {
  return {
    name: "growaloy",

    async send(env: SmsEnv, message: ResolvedSmsMessage): Promise<SmsResult> {
      const apiKey = apiKeyOf(env);
      if (!apiKey) {
        throw new SmsError(
          "provider_error",
          "growaloy: `GROWALOY_API_KEY` must be set on this Worker's env. Set it in " +
            "packages/env/.env and run pnpm env:setup for local development, and with " +
            "`wrangler secret put` for a deployed Worker."
        );
      }

      if (message.to.length > MAX_RECIPIENTS) {
        throw new SmsError(
          "invalid_message",
          `growaloy: ${message.to.length} recipients. One send takes at most ` +
            `${MAX_RECIPIENTS}; send a larger broadcast through the queue capability.`
        );
      }

      const callerKey = message.idempotencyKey;
      if (callerKey !== undefined && callerKey.length > MAX_KEY_LENGTH) {
        throw new SmsError(
          "invalid_message",
          `growaloy: the idempotency key has ${callerKey.length} characters. Growaloy ` +
            `takes at most ${MAX_KEY_LENGTH}.`
        );
      }

      const bodyLength = [...message.body].length;
      if (bodyLength > MAX_BODY_LENGTH) {
        throw new SmsError(
          "message_too_long",
          `growaloy: the body has ${bodyLength} characters. Growaloy takes at ` +
            `most ${MAX_BODY_LENGTH}.`
        );
      }

      // Checked across the whole list before the request, so a bad number never spends the batch.
      for (const recipient of message.to) {
        if (!BANGLADESH_NUMBER.test(recipient)) {
          throw new SmsError(
            "invalid_number",
            `growaloy: ${recipient} is not a Bangladeshi number. This provider sends to ` +
              `${BANGLADESH_PREFIX} numbers only.`
          );
        }
      }

      const endpoint = messagesUrl(env);
      const key = callerKey ?? crypto.randomUUID();
      // Only the caller's own key makes a repeat safe: the caller's retry sends the same key,
      // and Growaloy answers it with the first send. A key made here dies with this call.
      const ambiguousRetryable = callerKey !== undefined;

      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            authorization: `Bearer ${apiKey}`,
            "idempotency-key": key,
          },
          body: JSON.stringify({ to: message.to, body: message.body }),
          // Following a redirect would replay the Bearer header at whatever host it names.
          // Workers throw on `redirect: "error"`, so ask for the raw 3xx and refuse it below.
          redirect: "manual",
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (error) {
        const timedOut =
          error instanceof DOMException && error.name === "TimeoutError";
        throw new SmsError(
          "provider_error",
          timedOut ? "growaloy: request timed out" : "growaloy: request failed",
          { cause: error, retryable: ambiguousRetryable }
        );
      }

      if (response.status >= 300 && response.status < 400) {
        // A configuration fault, not a blip: the same URL redirects again.
        throw new SmsError(
          "provider_error",
          `growaloy: refused redirect (HTTP ${response.status})`,
          { providerCode: String(response.status), retryable: false }
        );
      }

      // Read the text first, so a body that is not JSON can still name itself in the error.
      // The timeout also covers this read, and a body cut off mid-read may hide a sent message.
      let text: string;
      try {
        text = await response.text();
      } catch (error) {
        throw new SmsError(
          "provider_error",
          `growaloy: the response body could not be read (HTTP ${response.status})`,
          {
            cause: error,
            providerCode: String(response.status),
            retryable: ambiguousRetryable,
          }
        );
      }
      let body: GrowaloyResponse;
      try {
        body = JSON.parse(text) as GrowaloyResponse;
      } catch (error) {
        const extract = text.replaceAll(/\s+/g, " ").trim().slice(0, 200);
        const { status } = response;
        // A 2xx or 5xx with an unreadable body may hide a sent message, so it is ambiguous. A
        // 4xx answered the request and refused it, so a repeat gets the same answer.
        throw new SmsError(
          status === 429 ? "rate_limited" : "provider_error",
          `growaloy: unreadable response (HTTP ${status}): ${extract === "" ? "(empty body)" : extract}`,
          {
            cause: error,
            providerCode: String(status),
            retryable:
              status === 429 ||
              (ambiguousRetryable &&
                (status >= 500 || (status >= 200 && status < 300))),
          }
        );
      }

      if (response.status < 200 || response.status >= 300) {
        throw normalize(body?.error, response.status, ambiguousRetryable);
      }

      if (
        (response.status !== 200 && response.status !== 201) ||
        !Array.isArray(body?.messages)
      ) {
        throw new SmsError(
          "provider_error",
          `growaloy: HTTP ${response.status} without a messages list`,
          { providerCode: String(response.status), retryable: false }
        );
      }

      const messages = body.messages as GrowaloyMessage[];
      const skipped = Array.isArray(body.skipped)
        ? body.skipped.map(skippedNumber)
        : [];

      if (body.replayed === true) {
        checkReplay(key, message, messages, skipped);
      }

      if (messages.length === 0) {
        if (skipped.length > 0) {
          throw new SmsError(
            "opted_out",
            "growaloy: every recipient has opted out; nothing was sent",
            { providerCode: "skipped" }
          );
        }
        throw new SmsError(
          "provider_error",
          "growaloy: send accepted but the response listed no messages",
          { providerCode: String(response.status) }
        );
      }

      const id = messages[0]?.id;
      const messageId =
        typeof id === "string" || typeof id === "number" ? String(id) : "";
      if (!messageId) {
        // The message may well have gone out, so claim no id and invite no retry.
        throw new SmsError(
          "provider_error",
          "growaloy: send accepted but the first message carried no id",
          { providerCode: String(response.status) }
        );
      }
      return { messageId };
    },

    status(env: SmsEnv, messageId: string): Promise<SmsDeliveryReport> {
      return checkStatus(env, messageId);
    },
  };
}

function apiKeyOf(env: SmsEnv): string {
  return typeof env.GROWALOY_API_KEY === "string" ? env.GROWALOY_API_KEY : "";
}

/** `<base>/v1/messages`. `send()` and `status()` both resolve it here, so a check goes where the send went. */
function messagesUrl(env: SmsEnv): string {
  const baseUrl =
    typeof env.GROWALOY_API_URL === "string" && env.GROWALOY_API_URL
      ? env.GROWALOY_API_URL
      : DEFAULT_API_URL;
  return `${baseUrl.replace(/\/+$/, "")}/v1/messages`;
}

/**
 * Growaloy's documented message statuses (`messageOne` of `GET /v1/messages/:id`). A word not
 * listed here is not one this provider can vouch for, because `/v1` may add statuses.
 */
const DELIVERY_STATUSES: Readonly<Record<string, SmsDeliveryStatus>> = {
  queued: "pending",
  sent: "sent",
  delivered: "delivered",
  failed: "rejected",
  expired: "rejected",
  cancelled: "rejected",
};

interface GrowaloyStatusResponse {
  message?: {
    id?: unknown;
    status?: unknown;
    providerStatus?: unknown;
    deliveredAt?: unknown;
  };
}

/**
 * `GET <base>/v1/messages/:id` with the Bearer key. A missing id, or another organization's,
 * answers 404, which reads `unknown` (`http_error`) with `httpStatus: 404`.
 *
 * Trust rule: the answer counts only when its `message.id` is the id asked about. Every answer
 * that is not about this message, and every failure to get one, is `unknown`.
 *
 * A missing key answers `unknown` (`not_configured`) without a request, rather than throwing as
 * `send()` does: a check is a report, and the send it reports on already happened.
 */
async function checkStatus(
  env: SmsEnv,
  messageId: string
): Promise<SmsDeliveryReport> {
  const apiKey = apiKeyOf(env);
  if (!apiKey) {
    return { status: "unknown", reason: "not_configured" };
  }

  let response: Response;
  try {
    response = await fetch(
      `${messagesUrl(env)}/${encodeURIComponent(messageId)}`,
      {
        method: "GET",
        headers: {
          accept: "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        // The Bearer header must not follow a redirect to another host, as in `send()`.
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }
    );
  } catch (error) {
    const timedOut =
      error instanceof DOMException && error.name === "TimeoutError";
    return {
      status: "unknown",
      reason: timedOut ? "timeout" : "request_failed",
    };
  }

  if (response.status >= 300 && response.status < 400) {
    return {
      status: "unknown",
      reason: "redirect",
      httpStatus: response.status,
    };
  }
  if (response.status !== 200) {
    return {
      status: "unknown",
      reason: "http_error",
      httpStatus: response.status,
    };
  }

  let body: GrowaloyStatusResponse;
  try {
    body = (await response.json()) as GrowaloyStatusResponse;
  } catch (error) {
    // The timeout also covers the body read.
    const timedOut =
      error instanceof DOMException && error.name === "TimeoutError";
    return { status: "unknown", reason: timedOut ? "timeout" : "unreadable" };
  }
  const found = body?.message;
  if (typeof found !== "object" || found === null) {
    return { status: "unknown", reason: "unreadable" };
  }

  const text = typeof found.status === "string" ? found.status : undefined;
  const providerCode =
    typeof found.providerStatus === "string" ? found.providerStatus : undefined;
  const raw = {
    ...(text === undefined ? {} : { text }),
    ...(providerCode === undefined ? {} : { providerCode }),
  };
  if (text === undefined) {
    return { ...raw, status: "unknown", reason: "unreadable" };
  }
  if (found.id !== messageId) {
    return { ...raw, status: "unknown", reason: "id_mismatch" };
  }
  const status = Object.hasOwn(DELIVERY_STATUSES, text)
    ? DELIVERY_STATUSES[text]
    : undefined;
  if (status === undefined) {
    return { ...raw, status: "unknown", reason: "undocumented_status" };
  }
  if (status !== "delivered") {
    return { ...raw, status };
  }
  const deliveredAt =
    typeof found.deliveredAt === "string"
      ? new Date(found.deliveredAt)
      : undefined;
  return {
    ...raw,
    status,
    ...(deliveredAt !== undefined && !Number.isNaN(deliveredAt.getTime())
      ? { deliveredAt }
      : {}),
  };
}

/** A `skipped` entry is a number, or an object that names one in `to`. */
function skippedNumber(entry: unknown): string {
  if (typeof entry === "string") {
    return entry;
  }
  if (entry !== null && typeof entry === "object" && "to" in entry) {
    return String((entry as { to: unknown }).to);
  }
  return "";
}

/**
 * Growaloy answers a reused key with the first send and never reads the new body or numbers.
 * Without this check a caller that reused a key for a new message, such as a new one-time
 * code, gets a success while the person gets the old text or nothing.
 */
function checkReplay(
  key: string,
  message: ResolvedSmsMessage,
  messages: GrowaloyMessage[],
  skipped: string[]
): void {
  const sent = new Set(message.to);
  const answered = new Set<string>(skipped);
  let differs = false;

  for (const entry of messages) {
    const to = typeof entry.to === "string" ? entry.to : "";
    answered.add(to);
    if (!sent.has(to)) {
      differs = true;
    }
    if (typeof entry.body === "string" && entry.body !== message.body) {
      differs = true;
    }
  }
  for (const recipient of sent) {
    if (!answered.has(recipient)) {
      differs = true;
    }
  }

  if (differs) {
    throw new SmsError(
      "invalid_message",
      `growaloy: idempotency key ${key} was used for a different message`,
      { providerCode: "replayed" }
    );
  }
}

function normalize(
  error: GrowaloyResponse["error"],
  status: number,
  ambiguousRetryable: boolean
): SmsError {
  const code =
    typeof error?.code === "string" && error.code ? error.code : undefined;
  const detail =
    typeof error?.message === "string" && error.message
      ? error.message
      : code === undefined
        ? `HTTP ${status} with no error code`
        : `code ${code}`;
  const mapped = mapError(code, status);
  return new SmsError(mapped, `growaloy: ${detail}`, {
    providerCode: code ?? String(status),
    retryable:
      mapped === "rate_limited" ||
      (mapped === "provider_error" &&
        ambiguousRetryable &&
        (code === "internal_error" || status >= 500)),
  });
}

/**
 * Growaloy's documented error codes, mapped onto the capability's. An unknown code maps by its
 * HTTP status, because `/v1` may add codes without notice.
 */
function mapError(code: string | undefined, status: number): SmsErrorCode {
  if (code !== undefined && ACCOUNT_CODES.has(code)) {
    return "account_error";
  }
  // Nothing was sent or charged, whatever the body says.
  if (code === "rate_limited" || status === 429) {
    return "rate_limited";
  }
  // `invalid_input` after the guards above passed means the docs and this provider disagree,
  // which is not the caller's mistake, so it is not `invalid_message`.
  return "provider_error";
}
