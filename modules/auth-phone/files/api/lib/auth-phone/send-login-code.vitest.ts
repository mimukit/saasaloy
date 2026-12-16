import type { logSms } from "@repo/db/repositories/sms-messages";
import { sendLoginCode } from "@repo/auth/phone";
import { sms, SmsError } from "@repo/sms";
import type { ResolvedSmsMessage } from "@repo/sms";
import { beforeEach, describe, expect, it, vi } from "vitest";

// `sendLoginCode` sends one idempotency key per call and retries a retryable
// `provider_error` once with the same key (plan 0140, Phase 6; ADR 0078).
//
// A recording provider is registered after the generated spread, the way a project adds its
// own provider, so each test scripts the answers and reads the key with no vendor. `logSms`
// is replaced with a recorder, so the test counts the `sms_messages` rows without a database.
//
// In the saasaloy repo this file is named `.vitest.ts`, so `pnpm test:modules`, which runs
// `node --test` over `*.test.ts`, does not collect it. The descriptor renames it.

type LogEntry = Parameters<typeof logSms>[1];

const rows = vi.hoisted((): LogEntry[] => []);

vi.mock(
  import("@repo/db/repositories/sms-messages"),
  async (importOriginal) => {
    const original = await importOriginal();
    return {
      ...original,
      logSms: async (_db: unknown, entry: LogEntry) => {
        rows.push(entry);
      },
    };
  }
);

const sent: ResolvedSmsMessage[] = [];
let answers: (Error | null)[] = [];

if (!sms.providers.some((provider) => provider.name === "test-scripted")) {
  sms.providers.push({
    name: "test-scripted",
    send: async (_env, message) => {
      sent.push(message);
      const answer = answers.shift() ?? null;
      if (answer) {
        throw answer;
      }
      return { messageId: `test-${sent.length}` };
    },
  });
}

const ENV = { SMS_PROVIDER: "test-scripted" };
const PHONE = "+8801712345678";
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/;

function ambiguous() {
  return new SmsError("provider_error", "test: request timed out", {
    retryable: true,
  });
}

describe(sendLoginCode, () => {
  beforeEach(() => {
    sent.length = 0;
    rows.length = 0;
    answers = [];
  });

  it("sends a UUID as the key, never the code, and writes one sent row", async () => {
    await sendLoginCode(ENV, PHONE, "123456", "sign_in");

    expect(sent).toHaveLength(1);
    expect(sent[0]?.idempotencyKey).toMatch(UUID);
    expect(sent[0]?.idempotencyKey).not.toContain("123456");
    expect(rows).toMatchObject([{ status: "sent", providerRef: "test-1" }]);
  });

  it("makes a new key for each call", async () => {
    await sendLoginCode(ENV, PHONE, "123456", "sign_in");
    await sendLoginCode(ENV, PHONE, "654321", "sign_in");

    expect(sent[0]?.idempotencyKey).not.toBe(sent[1]?.idempotencyKey);
  });

  it("retries a retryable provider_error once with the same key, and writes one sent row", async () => {
    answers = [ambiguous()];

    await sendLoginCode(ENV, PHONE, "123456", "sign_in");

    expect(sent).toHaveLength(2);
    expect(sent[1]?.idempotencyKey).toBe(sent[0]?.idempotencyKey);
    expect(rows).toMatchObject([{ status: "sent", providerRef: "test-2" }]);
  });

  it("writes one failed row when the retry fails too", async () => {
    answers = [ambiguous(), ambiguous()];

    await expect(
      sendLoginCode(ENV, PHONE, "123456", "sign_in")
    ).rejects.toMatchObject({ code: "provider_error" });

    expect(sent).toHaveLength(2);
    expect(rows).toMatchObject([{ status: "failed" }]);
    expect(rows).toHaveLength(1);
  });

  it("does not retry rate_limited", async () => {
    answers = [
      new SmsError("rate_limited", "test: slow down", { retryable: true }),
    ];

    await expect(
      sendLoginCode(ENV, PHONE, "123456", "sign_in")
    ).rejects.toMatchObject({ code: "rate_limited" });

    expect(sent).toHaveLength(1);
    expect(rows).toMatchObject([{ status: "failed" }]);
  });

  it("does not retry a provider_error that is not retryable", async () => {
    answers = [new SmsError("provider_error", "test: refused redirect")];

    await expect(
      sendLoginCode(ENV, PHONE, "123456", "sign_in")
    ).rejects.toMatchObject({ code: "provider_error", retryable: false });

    expect(sent).toHaveLength(1);
    expect(rows).toHaveLength(1);
  });
});
