import type { SendEmail } from "@cloudflare/workers-types";
import { EmailError } from "../provider";
import type {
  EmailEnv,
  EmailErrorCode,
  EmailProvider,
  EmailResult,
  ResolvedEmailMessage,
} from "../provider";

// Cloudflare Email Sending, reached through a Worker binding. There is no API key and
// no secret here — the `send_email` binding in apps/api/wrangler.jsonc *is* the
// credential, which is why this provider declares no envVars of its own.
//
// Requires a Workers **paid plan** and a domain onboarded through the Cloudflare
// dashboard (Compute → Email Service → Email Sending). Neither is something the CLI
// can do or check for you; `email-console` exists so local dev needs neither.
//
// The binding takes no idempotency key, so this provider ignores `idempotencyKey`, and a retry can
// double-send. An `X-` header would only label the message: Cloudflare does not deduplicate on it.
// https://developers.cloudflare.com/email-service/api/send-emails/workers-api/
//
// `SendEmail` is imported from @cloudflare/workers-types, never read as an ambient
// global. The barrel in packages/email/src/index.ts imports this file, so every
// workspace that imports `@repo/email` compiles it, packages/email-react included, and
// none of them should need Worker types of its own. A type-only import resolves from this
// file's package, which this module's descriptor gives the devDependency. Nothing is
// imported at runtime.

export interface CloudflareEmailOptions {
  /** Binding name in wrangler.jsonc. The module's own patch writes `EMAIL`. */
  binding?: string;
}

/**
 * Cloudflare's runtime rejects a send by throwing an error carrying a `code` string.
 * Those codes appear nowhere in @cloudflare/workers-types — they are runtime-only
 * values, so this table is ours to keep accurate. Anything unlisted falls through to
 * `provider_error` / `retryable: false`: guessing that an unknown failure is safe to
 * retry is the more expensive mistake (duplicate mail, or a hot loop against a hard
 * rejection). Add a row when you meet a new code in the wild.
 */
const ERROR_CODES: Record<
  string,
  { code: EmailErrorCode; retryable: boolean }
> = {
  E_SENDER_NOT_VERIFIED: { code: "sender_not_verified", retryable: false },
  E_RATE_LIMIT_EXCEEDED: { code: "rate_limited", retryable: true },
  E_CONTENT_TOO_LARGE: { code: "too_large", retryable: false },
  // The one failure here that is Cloudflare's rather than the message's: nothing about
  // re-sending the same bytes is doomed, so it is the one unmapped-by-default code that
  // has to be listed explicitly to escape the `retryable: false` fallback above.
  E_INTERNAL_SERVER_ERROR: { code: "provider_error", retryable: true },
};

export function cloudflare(
  options: CloudflareEmailOptions = {}
): EmailProvider {
  const bindingName = options.binding ?? "EMAIL";

  return {
    name: "cloudflare",

    async send(
      env: EmailEnv,
      message: ResolvedEmailMessage
    ): Promise<EmailResult> {
      const binding = env[bindingName] as SendEmail | undefined;
      if (!binding || typeof binding.send !== "function") {
        throw new EmailError(
          "provider_error",
          `No \`${bindingName}\` Email Sending binding on this Worker's env. Check the ` +
            "send_email entry in apps/api/wrangler.jsonc, and that this account is on a " +
            "Workers paid plan with a domain onboarded to Email Service."
        );
      }

      try {
        const result = await binding.send({
          from: message.from,
          html: message.html,
          subject: message.subject,
          text: message.text,
          to: message.to,
          ...(message.replyTo ? { replyTo: message.replyTo } : {}),
        });
        return { messageId: result.messageId };
      } catch (error) {
        throw normalize(error);
      }
    },
  };
}

function normalize(cause: unknown): EmailError {
  if (cause instanceof EmailError) {
    return cause;
  }

  const providerCode = readCode(cause);
  const mapped = providerCode ? ERROR_CODES[providerCode] : undefined;
  const message = cause instanceof Error ? cause.message : String(cause);

  return new EmailError(mapped?.code ?? "provider_error", message, {
    cause,
    providerCode,
    retryable: mapped?.retryable ?? false,
  });
}

function readCode(cause: unknown): string | undefined {
  if (typeof cause !== "object" || cause === null) {
    return undefined;
  }
  const { code } = cause as { code?: unknown };
  return typeof code === "string" ? code : undefined;
}
