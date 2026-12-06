import { SmsError } from "../provider";
import type {
  ResolvedSmsMessage,
  SmsEnv,
  SmsErrorCode,
  SmsProvider,
  SmsResult,
} from "../provider";

// White Info BD, a Bangladeshi bulk-SMS gateway, reached over HTTPS: `POST <base>/api/v1/messages`
// with a JSON body and a Bearer key. No SDK and no Workers binding, so this provider adds no npm
// dependency and packages/sms stays at zero runtime dependencies (ADR 0020).
//
// Three things about this gateway that break a provider copied from `email-plunk`:
//
// 1. **The HTTP status is not the result.** The vendor does not document which status comes with
//    an error `code`, so success is `code === 1000` in the JSON body and `response.ok` is never
//    read.
// 2. **The caller's IP must be whitelisted**, else code `2003`. Workers have no fixed egress IP,
//    so `WHITEINFOBD_API_URL` can name a relay with a fixed IP that the project owns.
// 3. **The batch form reports one `code` and one `message_id` for the whole list.** A partly
//    rejected batch can read as a success, so this provider sends one request per recipient and
//    stops at the first rejection. Earlier recipients stay sent.
//
// Bangladesh only. International traffic belongs to another provider, so a recipient outside
// `+880` is refused before anything is sent.

const DEFAULT_API_URL = "https://sms.whiteinfobd.com";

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

const SUCCESS_CODE = "1000";

interface WhiteinfobdPayload {
  sender_id: string;
  numbers: string;
  body: string;
}

interface WhiteinfobdResponse {
  code?: unknown;
  message?: unknown;
  message_id?: unknown;
}

export function whiteinfobd(): SmsProvider {
  return {
    name: "whiteinfobd",

    async send(env: SmsEnv, message: ResolvedSmsMessage): Promise<SmsResult> {
      const apiKey =
        typeof env.WHITEINFOBD_API_KEY === "string"
          ? env.WHITEINFOBD_API_KEY
          : "";
      if (!apiKey) {
        throw new SmsError(
          "provider_error",
          "whiteinfobd: `WHITEINFOBD_API_KEY` must be set on this Worker's env. Set it in " +
            "packages/env/.env and run pnpm env:setup for local development, and with " +
            "`wrangler secret put` for a deployed Worker."
        );
      }

      // The gateway requires `sender_id`. The core leaves the sender optional on purpose, so the
      // requirement is checked here, where it is true.
      if (!message.from) {
        throw new SmsError(
          "invalid_message",
          "whiteinfobd: no sender. Set `SMS_FROM` to a sender id approved for the White Info BD " +
            "account, or pass `from` on the message."
        );
      }

      // Checked across the whole list before the first request, so no real SMS is spent on the
      // recipients before a bad one.
      for (const recipient of message.to) {
        if (!BANGLADESH_NUMBER.test(recipient)) {
          throw new SmsError(
            "invalid_number",
            `whiteinfobd: ${recipient} is not a Bangladeshi number. This provider sends to ` +
              `${BANGLADESH_PREFIX} numbers only.`
          );
        }
      }

      const baseUrl =
        typeof env.WHITEINFOBD_API_URL === "string" && env.WHITEINFOBD_API_URL
          ? env.WHITEINFOBD_API_URL
          : DEFAULT_API_URL;
      const endpoint = `${baseUrl.replace(/\/+$/, "")}/api/v1/messages`;

      let messageId = "";

      for (const recipient of message.to) {
        const id = await sendOne(endpoint, apiKey, {
          sender_id: message.from,
          numbers: recipient.slice(1),
          body: message.body,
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
  payload: WhiteinfobdPayload
): Promise<string> {
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        // The header, not the documented `api_key` query parameter: access logs keep URLs.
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
        ? "whiteinfobd: request timed out"
        : "whiteinfobd: request failed",
      { cause: error, retryable: false }
    );
  }

  if (response.status >= 300 && response.status < 400) {
    throw new SmsError(
      "provider_error",
      `whiteinfobd: refused redirect (HTTP ${response.status})`,
      { retryable: false }
    );
  }

  // Read the text first, so a body that is not JSON can still name itself in the error.
  const text = await response.text();
  let body: WhiteinfobdResponse;
  try {
    body = JSON.parse(text) as WhiteinfobdResponse;
  } catch (error) {
    // Without the extract, a 502 from a proxy and a changed gateway format read the same in logs.
    const extract = text.replaceAll(/\s+/g, " ").trim().slice(0, 200);
    throw new SmsError(
      "provider_error",
      `whiteinfobd: unreadable response (HTTP ${response.status}): ${extract === "" ? "(empty body)" : extract}`,
      { cause: error, retryable: false }
    );
  }

  const code =
    typeof body?.code === "string" || typeof body?.code === "number"
      ? String(body.code)
      : undefined;

  // `1000` is success whatever `approval` holds: the contract has no pending state.
  if (code !== SUCCESS_CODE) {
    throw normalize(code, body?.message);
  }

  const messageId =
    typeof body.message_id === "string" || typeof body.message_id === "number"
      ? String(body.message_id)
      : "";
  if (!messageId) {
    // The message may well have gone out, so claim no id and invite no retry.
    throw new SmsError(
      "provider_error",
      "whiteinfobd: send accepted but the response carried no message_id"
    );
  }
  return messageId;
}

function normalize(code: string | undefined, description: unknown): SmsError {
  const detail =
    typeof description === "string" && description
      ? description
      : code === undefined
        ? "response carried no code"
        : `code ${code}`;
  return new SmsError(mapCode(code), `whiteinfobd: ${detail}`, {
    providerCode: code,
    retryable: false,
  });
}

/**
 * White Info BD's documented error codes, mapped onto the capability's. No code is retryable:
 * the vendor publishes no code that proves it did not accept the message.
 */
function mapCode(code: string | undefined): SmsErrorCode {
  switch (code) {
    case "2006": {
      // Recipient number invalid or malformed
      return "invalid_number";
    }

    case "2001": // No API key passed
    case "2002": // API key invalid or expired
    case "2003": // IP not whitelisted
    case "2005": // Sender ID not approved
    case "3000": {
      // Balance lower than the SMS cost
      return "account_error";
    }

    default: {
      // `2004` (missing parameter) stays here: the provider always sends all three fields, so it
      // means a changed vendor contract, not a bad message.
      return "provider_error";
    }
  }
}
