import { AwsClient } from "aws4fetch";
import { EmailError } from "../provider";
import type {
  EmailEnv,
  EmailErrorCode,
  EmailProvider,
  EmailResult,
  ResolvedEmailMessage,
} from "../provider";

// Amazon SES v2 `SendEmail`, signed with AWS Signature V4 by `aws4fetch` and sent with this
// file's own `fetch`. Three env keys, read off the `env` the core hands in: `SES_REGION`,
// `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY`.
//
// Only `AwsClient.sign()` is called, never `AwsClient.fetch()`: `fetch()` retries a 5xx or a 429
// up to ten times by default, and a retry after SES accepted the message delivers it twice. The
// package never retries; a caller decides from `EmailError.retryable`.
//
// A retry can still double-send, with or without an `idempotencyKey`. SES `SendEmail` takes no
// idempotency key, so this provider ignores the field. A request that fails after SES accepted it
// (a timeout, a dropped connection) is reported as retryable, and a caller that retries may
// deliver the message twice.
// https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html

const REGION_PATTERN = /^[a-z]{2}(-[a-z]+)+-\d$/;

// SES documents the charset value in upper case, and this is a wire value, not a decoder label.
// oxlint-disable-next-line unicorn/text-encoding-identifier-case
const CHARSET = "UTF-8";

/**
 * SES answers a rejection with an HTTP status and an error type, carried in the
 * `x-amzn-ErrorType` header and in the JSON body. Status decides first; a type listed here then
 * refines it. An unlisted type keeps the status's mapping, and an unrecognized status is
 * `provider_error` / `retryable: false`, because a wrong retry means duplicate mail.
 */
const ERROR_TYPES: Record<
  string,
  { code: EmailErrorCode; retryable: boolean }
> = {
  TooManyRequestsException: { code: "rate_limited", retryable: true },
  // The account's sending quota or rate: a resend in the same window fails again.
  LimitExceededException: { code: "rate_limited", retryable: false },
  MailFromDomainNotVerifiedException: {
    code: "sender_not_verified",
    retryable: false,
  },
  SendingPausedException: { code: "provider_error", retryable: false },
  AccountSuspendedException: { code: "provider_error", retryable: false },
  // The sandbox's "Email address is not verified" also arrives as `MessageRejected`, and it stays
  // `provider_error` until a recorded response pins the message to match.
  MessageRejected: { code: "provider_error", retryable: false },
  BadRequestException: { code: "provider_error", retryable: false },
  NotFoundException: { code: "provider_error", retryable: false },
};

interface SesPayload {
  FromEmailAddress: string;
  Destination: { ToAddresses: string[] };
  ReplyToAddresses?: string[];
  Content: {
    Simple: {
      Subject: { Data: string; Charset: typeof CHARSET };
      Body: {
        Html: { Data: string; Charset: typeof CHARSET };
        Text: { Data: string; Charset: typeof CHARSET };
      };
    };
  };
}

export function ses(): EmailProvider {
  return {
    name: "ses",

    async send(
      env: EmailEnv,
      message: ResolvedEmailMessage
    ): Promise<EmailResult> {
      const region = readKey(env, "SES_REGION");
      const accessKeyId = readKey(env, "SES_ACCESS_KEY_ID");
      const secretAccessKey = readKey(env, "SES_SECRET_ACCESS_KEY");
      if (!REGION_PATTERN.test(region)) {
        throw new EmailError(
          "provider_error",
          `ses: \`SES_REGION\` is not an AWS region name: ${region}. Use a value such as us-east-1.`
        );
      }

      const client = new AwsClient({
        accessKeyId,
        secretAccessKey,
        service: "ses",
        region,
      });

      let response: Response;
      try {
        const request = await client.sign(
          `https://email.${region}.amazonaws.com/v2/email/outbound-emails`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(toPayload(message)),
            // Following a redirect would replay the signed request at another host.
            // Workers throw on `redirect: "error"`, so ask for the raw 3xx and refuse it below.
            redirect: "manual",
            // Without a bound, a hung request holds the Worker's response open.
            signal: AbortSignal.timeout(10_000),
          }
        );
        response = await fetch(request);
      } catch (error) {
        const timedOut =
          error instanceof DOMException && error.name === "TimeoutError";
        throw new EmailError(
          "provider_error",
          timedOut ? "ses: request timed out" : "ses: request failed",
          { cause: error, retryable: true }
        );
      }

      if (response.status >= 300 && response.status < 400) {
        // A configuration fault, not a blip: the same URL redirects again.
        throw new EmailError(
          "provider_error",
          `ses: refused redirect (HTTP ${response.status})`,
          { providerCode: String(response.status), retryable: false }
        );
      }

      const body = await readJson(response);

      if (!response.ok) {
        throw normalize(response, body);
      }

      const messageId = (body as { MessageId?: unknown } | undefined)
        ?.MessageId;
      if (typeof messageId !== "string" || !messageId) {
        throw new EmailError(
          "provider_error",
          "ses: send succeeded but the response carried no MessageId"
        );
      }

      return { messageId };
    },
  };
}

function readKey(env: EmailEnv, key: string): string {
  const value = env[key];
  if (typeof value === "string" && value) {
    return value;
  }
  throw new EmailError(
    "provider_error",
    `No \`${key}\` on this Worker's env. Set it in packages/env/.env and run pnpm env:setup for local ` +
      `development, and run \`wrangler secret put ${key}\` for a deployed Worker.`
  );
}

function toPayload(message: ResolvedEmailMessage): SesPayload {
  return {
    FromEmailAddress: message.from,
    Destination: { ToAddresses: message.to },
    ...(message.replyTo ? { ReplyToAddresses: [message.replyTo] } : {}),
    Content: {
      Simple: {
        Subject: { Data: message.subject, Charset: CHARSET },
        Body: {
          Html: { Data: message.html, Charset: CHARSET },
          Text: { Data: message.text, Charset: CHARSET },
        },
      },
    },
  };
}

/** Parses the response body, tolerating a non-JSON one (an HTML error page, an empty 502). */
async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function normalize(response: Response, body: unknown): EmailError {
  const { status } = response;
  const errorType = readErrorType(response, body);
  const mapped = errorType ? ERROR_TYPES[errorType] : undefined;
  const fromStatus = mapStatus(status);
  const detail = readDetail(body) ?? `HTTP ${status}`;

  return new EmailError(
    mapped?.code ?? fromStatus.code,
    `ses: ${errorType ? `${errorType}: ` : ""}${detail}`,
    {
      providerCode: errorType ?? String(status),
      retryable: mapped?.retryable ?? fromStatus.retryable,
    }
  );
}

function mapStatus(status: number): {
  code: EmailErrorCode;
  retryable: boolean;
} {
  if (status === 429) {
    return { code: "rate_limited", retryable: true };
  }
  if (status >= 500) {
    return { code: "provider_error", retryable: true };
  }
  return { code: "provider_error", retryable: false };
}

/**
 * The header holds `Type:namespace-url`, and a JSON body may hold `__type` as `namespace#Type`
 * or a plain `code`. Each form reduces to the bare type name.
 */
function readErrorType(response: Response, body: unknown): string | undefined {
  const header = response.headers.get("x-amzn-errortype");
  if (header) {
    const type = header.split(":")[0]?.trim();
    if (type) {
      return type;
    }
  }
  if (typeof body !== "object" || body === null) {
    return undefined;
  }
  const { __type: typeField, code } = body as {
    __type?: unknown;
    code?: unknown;
  };
  if (typeof typeField === "string" && typeField) {
    return typeField.split("#").pop();
  }
  return typeof code === "string" && code ? code : undefined;
}

function readDetail(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) {
    return undefined;
  }
  const { message, Message } = body as { message?: unknown; Message?: unknown };
  const detail = message ?? Message;
  return typeof detail === "string" && detail ? detail : undefined;
}
