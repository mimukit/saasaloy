import { definePush } from "./define";
import type { PushEnv } from "./provider";
import { pushProviders } from "./providers.generated";

export { definePush } from "./define";
export type { PushClient, PushConfig, PushRegistry } from "./define";
export { PushError } from "./provider";
export type {
  PushEnv,
  PushErrorCode,
  PushErrorOptions,
  PushFailure,
  PushMessage,
  PushProvider,
  PushReceipt,
  PushTicket,
  ResolvedPushMessage,
} from "./provider";

// The provider registry. Each `push-<provider>` module adds a row to the `push.providers`
// table, and the CLI writes `./providers.generated.ts` from those rows on every run. A
// provider of your own goes after the spread, never in the generated file.
export const push = definePush({ providers: [...pushProviders] });

/**
 * The sender for this environment. A route does not call it to notify a person: it calls
 * `sendPush` from `apps/api/src/lib/send-push.ts`, which finds that person's devices.
 *
 * Throws when `PUSH_PROVIDER` is unset or names a provider that is not installed.
 */
export function createPush(env: PushEnv) {
  return push.create(env);
}
