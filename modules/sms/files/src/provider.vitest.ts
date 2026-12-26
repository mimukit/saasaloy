// Tests for the `retryable` coercion in `SmsError` (./provider.ts): only `rate_limited`
// and `provider_error` may carry `retryable: true`, whatever a provider passes.

import { describe, expect, it } from "vitest";
import { SmsError } from "./provider";
import type { SmsErrorCode } from "./provider";

const RETRYABLE: SmsErrorCode[] = ["rate_limited", "provider_error"];
const NOT_RETRYABLE: SmsErrorCode[] = [
  "invalid_number",
  "unroutable",
  "opted_out",
  "account_error",
  "message_too_long",
  "invalid_message",
];

describe("SmsError: retryable coercion", () => {
  for (const code of RETRYABLE) {
    it(`keeps retryable true for ${code}`, () => {
      expect(
        new SmsError(code, "x", { retryable: true }).retryable
      ).toBeTruthy();
    });
  }

  for (const code of NOT_RETRYABLE) {
    it(`forces retryable false for ${code}`, () => {
      expect(
        new SmsError(code, "x", { retryable: true }).retryable
      ).toBeFalsy();
    });
  }

  it("defaults retryable to false when the option is absent", () => {
    expect(new SmsError("provider_error", "x").retryable).toBeFalsy();
  });

  it("keeps the code, the message and the provider code", () => {
    const error = new SmsError("opted_out", "STOP received", {
      providerCode: "21610",
    });

    expect(error.code).toBe("opted_out");
    expect(error.message).toBe("STOP received");
    expect(error.providerCode).toBe("21610");
    expect.assert(error instanceof Error);
  });
});
