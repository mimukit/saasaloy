// The provider contract every `email-<provider>` module implements, plus the single
// error type providers normalize their failures into. Nothing in this file imports a
// vendor SDK or a Workers binding — the core of `packages/email` is provider-agnostic
// and has zero runtime dependencies (ADR 0001's amendment, ADR 0020).

/**
 * The Worker environment, handed to `createEmail(env)` whole rather than one binding
 * at a time. Deliberately opaque: *which* key a provider reads (an `EMAIL` binding, a
 * `RESEND_API_KEY` secret, nothing at all) is exactly what the calling route must not
 * have to know for providers to stay swappable.
 */
export interface EmailEnv {
  /** Which registered provider sends. Always required — there is no implicit default. */
  EMAIL_PROVIDER?: string;
  /**
   * Default sender address, used for any message that doesn't carry its own `from`.
   * Required for every provider except `console`; see `EmailProvider.defaultFrom`.
   */
  EMAIL_FROM?: string;
  [key: string]: unknown;
}

/** A message as a caller writes it. `from` and `text` are filled in by the core. */
export interface EmailMessage {
  to: string | string[];
  subject: string;
  html: string;
  /** Plaintext alternative. Derived from `html` when omitted — see `deriveText`. */
  text?: string;
  /** Overrides `EMAIL_FROM` for this one message. */
  from?: string;
  replyTo?: string;
  /**
   * Names this send, so a vendor that deduplicates on it delivers once however many times
   * the same call is retried. Optional: with no key, every call is a new message.
   *
   * Make it from the event the message reports, such as `order-<id>-shipped`, and make a new
   * one for every new message. Send the same content with the same key, because a vendor
   * compares the two or drops the second one unread. Never put a one-time code, a link token
   * or an address in it: a key can appear in logs.
   *
   * **A provider whose vendor takes no key ignores it** (`cloudflare`, `ses`, `console`), and
   * a retry there can still deliver twice. `retryable: true` does not promise otherwise.
   *
   * The core passes it unchanged. It rejects an empty or whitespace-only key as
   * `invalid_message` and sets no length cap, because the cap is the vendor's. A key of up to
   * 255 printable ASCII characters works under every shipped provider (ADR 0083).
   */
  idempotencyKey?: string;
}

/**
 * What a provider actually receives. The core resolves `from` (from `EMAIL_FROM`, then the
 * provider's `defaultFrom`),
 * derives `text` (from `html`) and normalizes `to` to an array first, so no provider
 * re-implements any of that.
 */
export interface ResolvedEmailMessage extends EmailMessage {
  to: string[];
  from: string;
  text: string;
}

/** Every provider returns the same thing: the id its service assigned the message. */
export interface EmailResult {
  messageId: string;
}

export interface EmailProvider {
  /** The value `EMAIL_PROVIDER` must hold to select this provider (e.g. "cloudflare"). */
  name: string;
  /**
   * The sender this provider falls back to when neither the message nor `EMAIL_FROM`
   * names one. Only a provider that sends no real mail sets it — `console` uses
   * `dev@localhost` — so a real provider still fails loudly on a missing sender.
   */
  defaultFrom?: string;
  send(env: EmailEnv, message: ResolvedEmailMessage): Promise<EmailResult>;
}

/** What a template returns: the message minus its recipients. */
export interface EmailContent {
  subject: string;
  html: string;
  text?: string;
}

/**
 * The template contract: `(props) => { subject, html, text? }`. See
 * `src/templates/welcome.ts` for a worked example.
 */
export type EmailTemplate<Props = void> = (props: Props) => EmailContent;

/**
 * Normalized failure codes. Providers map their own vendor codes onto these and keep
 * the raw one in `providerCode`, so a caller can branch on a stable value without
 * learning any provider's error vocabulary.
 */
export type EmailErrorCode =
  | "sender_not_verified"
  | "rate_limited"
  | "too_large"
  /**
   * The call itself is wrong: no sender could be resolved, `to` was empty, or the
   * `idempotencyKey` is blank, malformed or already used for a different message. Raised by
   * the core, or by a provider for its vendor's key rules, and never `retryable` — the same
   * call will fail identically until the caller or the config changes.
   */
  | "invalid_message"
  | "provider_error";

export interface EmailErrorOptions {
  /** Whether re-sending the same message could plausibly succeed. */
  retryable?: boolean;
  /** The provider's own code, verbatim (e.g. "E_RATE_LIMIT_EXCEEDED"). */
  providerCode?: string;
  cause?: unknown;
}

/**
 * The one error a `send()` throws — including the validation the core does before a
 * provider is reached, which surfaces as `invalid_message` rather than a bare `Error`
 * so a caller's `catch` only ever has one shape to handle. (Selecting the provider
 * happens earlier still, in `createEmail(env)`, and a bad `EMAIL_PROVIDER` throws a
 * plain `Error` there: it is a deploy-time misconfiguration, not a failed message.)
 *
 * The package itself never retries — a retry loop inside a request handler holds the
 * Worker's response open. `retryable` is the hook for a caller (or a future queue
 * consumer) to decide.
 */
export class EmailError extends Error {
  readonly code: EmailErrorCode;
  readonly retryable: boolean;
  readonly providerCode?: string;

  constructor(
    code: EmailErrorCode,
    message: string,
    options: EmailErrorOptions = {}
  ) {
    super(message, { cause: options.cause });
    this.name = "EmailError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.providerCode = options.providerCode;
  }
}
