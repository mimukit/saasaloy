import { PushError } from "../provider";
import type {
  PushEnv,
  PushErrorCode,
  PushFailure,
  PushProvider,
  PushReceipt,
  PushTicket,
  ResolvedPushMessage,
} from "../provider";

// The Expo Push Service over HTTPS, which hands each push to FCM for Android and to APNs
// for iOS. No SDK, so the provider adds no npm dependency. The contract is
// https://docs.expo.dev/push-notifications/sending-notifications/, read on 2026-12-26.
//
// A push has two answers. The send answers with one ticket per message, which only says that
// Expo took it. About 15 minutes later the receipt says what FCM or APNs did with it, and
// that is where `DeviceNotRegistered` usually shows. Expo deletes a receipt after 24 hours.

const DEFAULT_URL = "https://exp.host";

/** Bounds one request, the body read included. */
const REQUEST_TIMEOUT_MS = 15_000;

/** Expo's documented caps on one request. */
const MAX_MESSAGES = 100;
const MAX_RECEIPTS = 1000;

const EXPO_TOKEN = /^Expo(?:nent)?PushToken\[[^\]\s]+\]$/;

/** Expo's documented per-device codes. An unlisted one is a `provider_error`. */
const DEVICE_CODES: Readonly<Record<string, PushErrorCode>> = {
  DeviceNotRegistered: "unregistered",
  InvalidCredentials: "account_error",
  MessageRateExceeded: "rate_limited",
  MessageTooBig: "too_large",
  MismatchSenderId: "account_error",
};

/** One ticket or one receipt: both say `status`, and an error names its code in `details`. */
interface ExpoStatus {
  status?: unknown;
  id?: unknown;
  details?: { error?: unknown };
}

export function expoPush(): PushProvider {
  return {
    name: "expo",

    async send(
      env: PushEnv,
      message: ResolvedPushMessage
    ): Promise<PushTicket[]> {
      const tickets: PushTicket[] = [];
      const valid: string[] = [];
      for (const token of message.to) {
        if (EXPO_TOKEN.test(token)) {
          valid.push(token);
        } else {
          // One malformed token makes Expo refuse the whole request, so it never goes out.
          tickets.push({
            accepted: false,
            failure: { code: "unregistered", providerCode: "InvalidToken" },
            token,
          });
        }
      }

      for (let start = 0; start < valid.length; start += MAX_MESSAGES) {
        const tokens = valid.slice(start, start + MAX_MESSAGES);
        try {
          tickets.push(...(await sendChunk(env, message, tokens)));
        } catch (error) {
          // Nothing went out yet, so the caller can safely send all of it again.
          if (start === 0 || !(error instanceof PushError)) {
            throw error;
          }
          const failure: PushFailure = {
            code: error.code,
            ...(error.providerCode === undefined
              ? {}
              : { providerCode: error.providerCode }),
          };
          tickets.push(
            ...tokens.map((token) => ({
              accepted: false as const,
              failure,
              token,
            }))
          );
        }
      }
      return tickets;
    },

    async receipts(env: PushEnv, receiptIds: string[]): Promise<PushReceipt[]> {
      const receipts: PushReceipt[] = [];
      for (let start = 0; start < receiptIds.length; start += MAX_RECEIPTS) {
        const ids = receiptIds.slice(start, start + MAX_RECEIPTS);
        const data = await post(env, "getReceipts", { ids });
        if (typeof data !== "object" || data === null || Array.isArray(data)) {
          throw unreadable("getReceipts");
        }
        const found = data as Record<string, ExpoStatus | undefined>;
        for (const receiptId of ids) {
          const status = Object.hasOwn(found, receiptId)
            ? found[receiptId]
            : undefined;
          if (status?.status === "ok") {
            receipts.push({ receiptId });
          } else if (status?.status === "error") {
            receipts.push({ failure: failureOf(status), receiptId });
          }
        }
      }
      return receipts;
    },
  };
}

/** One request with one message per token, because Expo answers in message order. */
async function sendChunk(
  env: PushEnv,
  message: ResolvedPushMessage,
  tokens: string[]
): Promise<PushTicket[]> {
  const data = await post(
    env,
    "send",
    tokens.map((to) => ({
      to,
      title: message.title,
      ...(message.body === undefined ? {} : { body: message.body }),
      data: message.data,
      // Android's default priority waits while the phone sleeps.
      priority: "high",
      sound: "default",
      // On Android a repeat with the same tag replaces the first push, so a retry after a
      // timeout does not show two. `collapseId` would do that on iOS too, but FCM keeps only
      // four collapse keys for an offline phone and drops the other pushes.
      tag: message.id,
      ttl: message.ttlSeconds,
    }))
  );
  if (!Array.isArray(data) || data.length !== tokens.length) {
    throw unreadable("send");
  }
  return tokens.map((token, index) => {
    const ticket = data[index] as ExpoStatus | null;
    if (ticket?.status !== "ok") {
      return { accepted: false, failure: failureOf(ticket), token };
    }
    return {
      accepted: true,
      token,
      ...(typeof ticket.id === "string" && ticket.id
        ? { receiptId: ticket.id }
        : {}),
    };
  });
}

/** `POST <base>/--/api/v2/push/<path>`, and the `data` of the answer. */
async function post(
  env: PushEnv,
  path: "send" | "getReceipts",
  body: unknown
): Promise<unknown> {
  const accessToken = text(env.EXPO_ACCESS_TOKEN);
  const base = (text(env.EXPO_PUSH_URL) ?? DEFAULT_URL).replace(/\/+$/, "");

  let response: Response;
  let raw: string;
  try {
    response = await fetch(`${base}/--/api/v2/push/${path}`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        ...(accessToken === undefined
          ? {}
          : { authorization: `Bearer ${accessToken}` }),
      },
      body: JSON.stringify(body),
      // The Bearer header and the device tokens must not follow a redirect to another host.
      // Workers throw on `redirect: "error"`, so take the raw 3xx and refuse it below.
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    raw = await response.text();
  } catch (error) {
    // Expo says to repeat after a network error. It may have taken the push already; see
    // `tag` above.
    throw new PushError("provider_error", `expo: ${path} got no answer`, {
      cause: error,
      retryable: true,
    });
  }

  const { status } = response;
  if (status >= 300 && status < 400) {
    throw new PushError(
      "provider_error",
      `expo: refused redirect (HTTP ${status})`,
      { providerCode: String(status) }
    );
  }

  const answer = parse(raw);
  const vendorCode = text(answer?.errors?.[0]?.code);
  if (status < 200 || status >= 300 || vendorCode !== undefined) {
    throw requestError(path, status, vendorCode);
  }
  if (answer?.data === undefined) {
    throw unreadable(path);
  }
  return answer.data;
}

interface ExpoAnswer {
  data?: unknown;
  errors?: ({ code?: unknown } | null)[] | null;
}

function parse(raw: string): ExpoAnswer | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null ? value : undefined;
  } catch {
    return undefined;
  }
}

/** A request Expo refused whole. Expo's own message can quote a token, so it is left out. */
function requestError(
  path: string,
  status: number,
  vendorCode: string | undefined
): PushError {
  const providerCode = vendorCode ?? String(status);
  const message = `expo: ${path} refused (HTTP ${status}, ${providerCode})`;
  if (status === 429 || vendorCode === "TOO_MANY_REQUESTS") {
    return new PushError("rate_limited", message, {
      providerCode,
      retryable: true,
    });
  }
  if (status === 401 || status === 403 || vendorCode === "UNAUTHORIZED") {
    return new PushError("account_error", message, { providerCode });
  }
  if (status === 413) {
    return new PushError("too_large", message, { providerCode });
  }
  return new PushError("provider_error", message, {
    providerCode,
    retryable: status >= 500,
  });
}

/** A 2xx this provider cannot read. The pushes may be out, so it is not retryable. */
function unreadable(path: string): PushError {
  return new PushError("provider_error", `expo: unreadable ${path} answer`);
}

function failureOf(status: ExpoStatus | null | undefined): PushFailure {
  const providerCode = text(status?.details?.error);
  if (providerCode === undefined) {
    return { code: "provider_error" };
  }
  const code = Object.hasOwn(DEVICE_CODES, providerCode)
    ? DEVICE_CODES[providerCode]
    : undefined;
  return { code: code ?? "provider_error", providerCode };
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}
