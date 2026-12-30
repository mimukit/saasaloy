// The contract every `push-<provider>` module implements, and the one error type a provider
// normalizes its failures into. Nothing here imports a vendor SDK or a Workers binding
// (ADR 0020, ADR 0033).

/** The Worker environment, handed over whole so a caller never learns which key a provider reads. */
export interface PushEnv {
  /** Which registered provider sends. Always required: there is no default. */
  PUSH_PROVIDER?: string;
  [key: string]: unknown;
}

/** One push, to every device token in `to`. */
export interface PushMessage {
  /**
   * Names this push. A provider hands it to the vendor, so that a repeat replaces the first
   * one on the screen where the platform allows it. Pass the same id on a retry.
   */
  id: string;
  /** The vendor's device tokens. */
  to: string[];
  title: string;
  body?: string;
  /** Values the app reads when the push arrives or is tapped. Never a secret. */
  data?: Record<string, string>;
  /** How long the vendor may hold the push for an offline phone. Default: 4 hours. */
  ttlSeconds?: number;
}

/** What a provider receives: checked, clipped, and with the defaults filled in. */
export interface ResolvedPushMessage extends PushMessage {
  data: Record<string, string>;
  ttlSeconds: number;
}

/** Why one device, or a whole send, failed. A provider keeps the vendor's own code beside it. */
export type PushErrorCode =
  /** The device no longer takes pushes: the app is gone or the token is dead. Delete the token. */
  | "unregistered"
  | "too_large"
  | "rate_limited"
  /** The vendor account or its credentials are wrong. An operator must act. */
  | "account_error"
  /** The message never reached a provider. Raised by the core, never retryable. */
  | "invalid_message"
  | "provider_error";

/** One device's failure. */
export interface PushFailure {
  code: PushErrorCode;
  /** The vendor's own code, verbatim. */
  providerCode?: string;
}

/** What the vendor said about one token at send time. "Accepted" is not "delivered". */
export type PushTicket =
  | {
      token: string;
      accepted: true;
      /** Ask `receipts()` about this id later. Unset when the vendor gives none. */
      receiptId?: string;
    }
  | { token: string; accepted: false; failure: PushFailure };

/** What became of one accepted push. */
export interface PushReceipt {
  receiptId: string;
  /** Unset when the push was handed to the phone's platform. */
  failure?: PushFailure;
}

export interface PushProvider {
  /** The value `PUSH_PROVIDER` must hold to select this provider, such as "console". */
  name: string;
  /**
   * Send to every token and answer with one ticket for each. A failure of one device is a
   * ticket. Throw a `PushError` only when no device got the push.
   */
  send(env: PushEnv, message: ResolvedPushMessage): Promise<PushTicket[]>;
  /**
   * Ask what became of accepted pushes. Leave it out when the vendor has no receipts. An id
   * with no receipt yet is left out of the answer.
   */
  receipts?(env: PushEnv, receiptIds: string[]): Promise<PushReceipt[]>;
}

export interface PushErrorOptions {
  /** Whether the same send could succeed later. */
  retryable?: boolean;
  /** The vendor's own code, verbatim. */
  providerCode?: string;
  cause?: unknown;
}

/** The one error `send()` and `receipts()` throw. The package never retries by itself. */
export class PushError extends Error {
  readonly code: PushErrorCode;
  readonly retryable: boolean;
  readonly providerCode?: string;

  constructor(
    code: PushErrorCode,
    message: string,
    options: PushErrorOptions = {}
  ) {
    super(message, { cause: options.cause });
    this.name = "PushError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.providerCode = options.providerCode;
  }
}
