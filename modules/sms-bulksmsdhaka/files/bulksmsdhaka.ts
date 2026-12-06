import { SmsError } from "../provider";
import type {
  ResolvedSmsMessage,
  SmsEnv,
  SmsErrorCode,
  SmsProvider,
  SmsResult,
} from "../provider";

// Bulk SMS Dhaka, a Bangladeshi bulk-SMS gateway, reached over HTTPS: `POST <base>/api/v2/sms/send`
// with a JSON body and a Bearer key. No SDK and no Workers binding, so this provider adds no npm
// dependency and packages/sms stays at zero runtime dependencies (ADR 0020).
//
// Three things about this gateway that break a provider copied from `email-plunk`:
//
// 1. **Success is `success: true` in the body.** A proxy can answer 200 with an HTML page, so the
//    HTTP status alone is never trusted, and a `success: false` body maps by `error.code`
//    whatever the status.
// 2. **`sms/send` takes no idempotency key.** A timeout or an unreadable body may hide a sent and
//    billed message, so neither is retryable. The `sms/bulk` endpoint has a key, but it requires
//    IP whitelisting and a Worker has no fixed egress IP, so this provider sends one request per
//    recipient and stops at the first rejection. Earlier recipients stay sent.
// 3. **`FLOOD_LIMIT` is a 10-minute window** (more than 3 messages to one number). A caller retry
//    with a backoff of seconds fails again, so it is not retryable, unlike `RATE_LIMITED`.
//
// Bangladesh only. International traffic belongs to another provider, so a recipient outside
// `+880` is refused before anything is sent.

const DEFAULT_API_URL = "https://bulksmsdhaka.net";

/** Bounds one request. An abort is not retryable: the gateway may already have billed it. */
const REQUEST_TIMEOUT_MS = 15_000;

const BANGLADESH_PREFIX = "+880";

/**
 * `+880` and the ten national digits of a Bangladeshi mobile number.
 *
 * The api request boundary has its own half, `bangladeshMobile` in
 * `modules/validators/files/src/phone.ts`. The two cannot share a constant, because
 * `packages/sms` takes no runtime dependency (ADR 0020). Change one and read the other.
 */
const BANGLADESH_NUMBER = /^\+880\d{10}$/;

interface BulksmsdhakaPayload {
  to: string;
  sender_id: string;
  message: string;
}

interface BulksmsdhakaResponse {
  success?: unknown;
  data?: { message_id?: unknown };
  error?: { code?: unknown; message?: unknown };
}

export function bulksmsdhaka(): SmsProvider {
  return {
    name: "bulksmsdhaka",

    async send(env: SmsEnv, message: ResolvedSmsMessage): Promise<SmsResult> {
      const apiKey =
        typeof env.BULKSMSDHAKA_API_KEY === "string"
          ? env.BULKSMSDHAKA_API_KEY
          : "";
      if (!apiKey) {
        throw new SmsError(
          "provider_error",
          "bulksmsdhaka: `BULKSMSDHAKA_API_KEY` must be set on this Worker's env. Set it in " +
            "packages/env/.env and run pnpm env:setup for local development, and with " +
            "`wrangler secret put` for a deployed Worker."
        );
      }

      // The gateway requires `sender_id`. The core leaves the sender optional on purpose, so the
      // requirement is checked here, where it is true.
      if (!message.from) {
        throw new SmsError(
          "invalid_message",
          "bulksmsdhaka: no sender. Set `SMS_FROM` to a sender id approved for the Bulk SMS " +
            'Dhaka account, or to "1234" for non-masking, or pass `from` on the message.'
        );
      }

      // Checked across the whole list before the first request, so no real SMS is spent on the
      // recipients before a bad one.
      for (const recipient of message.to) {
        if (!BANGLADESH_NUMBER.test(recipient)) {
          throw new SmsError(
            "invalid_number",
            `bulksmsdhaka: ${recipient} is not a Bangladeshi number. This provider sends to ` +
              `${BANGLADESH_PREFIX} numbers only.`
          );
        }
      }

      const baseUrl =
        typeof env.BULKSMSDHAKA_API_URL === "string" && env.BULKSMSDHAKA_API_URL
          ? env.BULKSMSDHAKA_API_URL
          : DEFAULT_API_URL;
      const endpoint = `${baseUrl.replace(/\/+$/, "")}/api/v2/sms/send`;

      let messageId = "";

      for (const recipient of message.to) {
        const id = await sendOne(endpoint, apiKey, {
          to: recipient.slice(1),
          sender_id: message.from,
          message: message.body,
        });
        if (!messageId) {
          messageId = id;
        }
      }

      return { messageId };
    },
  };
}

async function sendOne(
  endpoint: string,
  apiKey: string,
  payload: BulksmsdhakaPayload
): Promise<string> {
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        // The gateway refuses a key in the URL (`KEY_IN_URL`) and ignores one in the body.
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      // Following a redirect would replay the Bearer header at whatever host it names. Workers
      // throw on `redirect: "error"`, so ask for the raw 3xx and refuse it below.
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    // Not retryable: the gateway may have accepted and billed the message before the connection
    // failed, and a retry would text the recipient twice.
    const timedOut =
      error instanceof DOMException && error.name === "TimeoutError";
    throw new SmsError(
      "provider_error",
      timedOut
        ? "bulksmsdhaka: request timed out"
        : "bulksmsdhaka: request failed",
      { cause: error, retryable: false }
    );
  }

  if (response.status >= 300 && response.status < 400) {
    throw new SmsError(
      "provider_error",
      `bulksmsdhaka: refused redirect (HTTP ${response.status})`,
      { retryable: false }
    );
  }

  // Read the text first, so a body that is not JSON can still name itself in the error.
  const text = await response.text();
  let body: BulksmsdhakaResponse;
  try {
    body = JSON.parse(text) as BulksmsdhakaResponse;
  } catch (error) {
    // Without the extract, a 502 from a proxy and a changed gateway format read the same in logs.
    const extract = text.replaceAll(/\s+/g, " ").trim().slice(0, 200);
    throw new SmsError(
      "provider_error",
      `bulksmsdhaka: unreadable response (HTTP ${response.status}): ${extract === "" ? "(empty body)" : extract}`,
      { cause: error, providerCode: String(response.status), retryable: false }
    );
  }

  // `success: true` is accepted whatever `data.status` holds: the contract has no pending state,
  // and the vendor refunds a message that later fails.
  if (body?.success !== true) {
    throw normalize(body?.error, response.status);
  }

  const id = body.data?.message_id;
  const messageId =
    typeof id === "string" || typeof id === "number" ? String(id) : "";
  if (!messageId) {
    // The message may well have gone out, so claim no id and invite no retry.
    throw new SmsError(
      "provider_error",
      "bulksmsdhaka: send accepted but the response carried no message_id"
    );
  }
  return messageId;
}

function normalize(
  error: BulksmsdhakaResponse["error"],
  status: number
): SmsError {
  const code =
    typeof error?.code === "string" && error.code ? error.code : undefined;
  const detail =
    typeof error?.message === "string" && error.message
      ? error.message
      : code === undefined
        ? "response carried no error code"
        : `code ${code}`;
  return new SmsError(mapCode(code), `bulksmsdhaka: ${detail}`, {
    providerCode: code ?? String(status),
    // Only a code proves the gateway did not send; a bare status could come from a proxy.
    retryable: code === "RATE_LIMITED" || code === "SERVER_ERROR",
  });
}

/** Bulk SMS Dhaka's documented `sms/send` error codes, mapped onto the capability's. */
function mapCode(code: string | undefined): SmsErrorCode {
  switch (code) {
    case "INVALID_NUMBER": {
      return "invalid_number";
    }

    case "MISSING_API_KEY":
    case "INVALID_API_KEY":
    case "TOO_MANY_FAILED_ATTEMPTS":
    case "ACCOUNT_INACTIVE":
    case "IP_NOT_ALLOWED":
    case "SENDER_NOT_APPROVED":
    case "INSUFFICIENT_BALANCE":
    case "DAILY_LIMIT_REACHED": // Clears at a day boundary, not on a caller retry
    case "FEATURE_DISABLED":
    case "LIMIT_REACHED": {
      return "account_error";
    }

    case "RATE_LIMITED":
    case "FLOOD_LIMIT": {
      return "rate_limited";
    }

    default: {
      // `SPAM_DETECTED` and `CONTENT_BLOCKED` stay here: a content code would change the sms
      // contract. `VALIDATION_ERROR` and `KEY_IN_URL` mean a changed vendor contract, because
      // the provider always sends all three fields and the key as a header.
      return "provider_error";
    }
  }
}
