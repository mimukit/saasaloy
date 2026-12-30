import { PushError } from "./provider";
import type {
  PushEnv,
  PushMessage,
  PushProvider,
  PushReceipt,
  PushTicket,
  ResolvedPushMessage,
} from "./provider";

// The provider registry and the `createPush(env)` factory behind it: provider selection,
// the message check, the clipping, and the error shape. A provider ships the vendor call.

export interface PushConfig {
  providers: PushProvider[];
}

/** What a caller sends with. Returned by `createPush(env)`. */
export interface PushClient {
  /** The selected provider's name. Stored on each device row. */
  provider: string;
  send(message: PushMessage): Promise<PushTicket[]>;
  /** Empty when the provider has no receipts. */
  receipts(receiptIds: string[]): Promise<PushReceipt[]>;
}

export interface PushRegistry {
  providers: PushProvider[];
  create(env: PushEnv): PushClient;
}

/**
 * Four hours. A push the vendor holds for an offline phone cannot be recalled, so it can
 * arrive after that person signed out and another one signed in. A short life limits that.
 */
export const DEFAULT_TTL_SECONDS = 4 * 60 * 60;

/**
 * Apple and Google refuse a payload above 4 KiB, and a phone shows a few lines. The caps
 * count code points; at four bytes each, both fields stay near 2.4 KB.
 */
export const MAX_TITLE_LENGTH = 100;
export const MAX_BODY_LENGTH = 500;

/**
 * Build the provider registry. The `providers` array holds the `push.providers` table, one
 * generated row for each `push-<provider>` module. See `src/index.ts`.
 */
export function definePush(config: PushConfig): PushRegistry {
  const { providers } = config;

  return {
    providers,
    create(env: PushEnv): PushClient {
      const provider = selectProvider(providers, env.PUSH_PROVIDER);

      return {
        provider: provider.name,
        async send(message: PushMessage): Promise<PushTicket[]> {
          // Outside `normalized`, so a bad message is never blamed on the provider.
          const resolved = resolve(message);
          return normalized(`${provider.name}: send failed`, () =>
            provider.send(env, resolved)
          );
        },
        async receipts(receiptIds: string[]): Promise<PushReceipt[]> {
          if (provider.receipts === undefined || receiptIds.length === 0) {
            return [];
          }
          const read = provider.receipts.bind(provider);
          return normalized(`${provider.name}: receipt check failed`, () =>
            read(env, receiptIds)
          );
        },
      };
    },
  };
}

/** Run a provider call, and wrap anything it throws that is not a `PushError`. */
async function normalized<T>(
  message: string,
  call: () => Promise<T>
): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof PushError) {
      throw error;
    }
    throw new PushError("provider_error", message, { cause: error });
  }
}

/**
 * `PUSH_PROVIDER` is required even with one provider installed, and an unknown value throws.
 * A deploy that silently stops sending, and a test run that silently starts, are both worse.
 */
function selectProvider(
  providers: PushProvider[],
  selected: string | undefined
): PushProvider {
  const registered = providers.map((provider) => provider.name);
  const known =
    registered.length > 0
      ? `Registered providers: ${registered.join(", ")}.`
      : "No providers are registered. Install one, such as `saasaloy add push-console`.";

  if (!selected) {
    throw new Error(`PUSH_PROVIDER is not set. ${known}`);
  }
  const provider = providers.find((candidate) => candidate.name === selected);
  if (!provider) {
    throw new Error(
      `PUSH_PROVIDER is "${selected}", which is not registered. ${known}`
    );
  }
  return provider;
}

function resolve(message: PushMessage): ResolvedPushMessage {
  if (message.to.length === 0 || message.to.some((token) => !token.trim())) {
    throw new PushError(
      "invalid_message",
      "`to` must hold at least one device token, and no blank one."
    );
  }
  if (!message.id.trim()) {
    throw new PushError("invalid_message", "`id` must name this push.");
  }
  const title = message.title.trim();
  if (!title) {
    throw new PushError("invalid_message", "The title is empty.");
  }
  const ttlSeconds = message.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 0) {
    throw new PushError(
      "invalid_message",
      "`ttlSeconds` must be a whole number of seconds, 0 or more."
    );
  }
  const body = message.body?.trim();
  return {
    // A repeated token would show the same push twice on one phone.
    to: [...new Set(message.to)],
    id: message.id,
    title: clip(title, MAX_TITLE_LENGTH),
    ...(body ? { body: clip(body, MAX_BODY_LENGTH) } : {}),
    data: { ...message.data },
    ttlSeconds,
  };
}

/** Cut on code points, so an emoji or a Bangla letter is never split in half. */
function clip(text: string, max: number): string {
  const points = [...text];
  return points.length <= max ? text : `${points.slice(0, max - 1).join("")}…`;
}
