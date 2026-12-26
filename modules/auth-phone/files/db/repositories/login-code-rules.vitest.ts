import { describe, expect, it } from "vitest";

import {
  liveTriesLeft,
  loginCodeIdentifier,
  loginCodePurposeOf,
  loginCodeState,
  parseLoginCodeIdentifier,
  parseLoginCodeValue,
} from "./login-code-rules";

const PHONE = "+12025550101";
const RULES = { attemptsAllowed: 3, lifeSeconds: 300 };
const NOW = new Date("2026-11-05T10:00:00Z");
const LATER = new Date("2026-11-05T10:04:00Z");
const MINUTE = 60_000;

describe(loginCodePurposeOf, () => {
  it("reads the reset template as a reset and any other as a sign-up", () => {
    expect(loginCodePurposeOf("password-reset-code")).toBe("password_reset");
    expect(loginCodePurposeOf("verification-code")).toBe("sign_up");
    expect(loginCodePurposeOf("order-shipped")).toBe("sign_up");
  });

  it("reads the sign-in template as a sign-in", () => {
    expect(loginCodePurposeOf("sign-in-code")).toBe("sign_in");
  });
});

describe(loginCodeIdentifier, () => {
  it("keeps a sign-in and a sign-up code under one identifier, as the plugin stores it", () => {
    expect(loginCodeIdentifier(PHONE, "sign_in")).toBe(
      `phone-number-otp-${PHONE}`
    );
    expect(loginCodeIdentifier(PHONE, "sign_up")).toBe(
      `phone-number-otp-${PHONE}`
    );
  });

  it("keeps a reset code under the reset identifier", () => {
    expect(loginCodeIdentifier(PHONE, "password_reset")).toBe(
      `phone-number-reset-${PHONE}`
    );
  });
});

describe(parseLoginCodeIdentifier, () => {
  it("reads a sign-up and a reset identifier", () => {
    expect(parseLoginCodeIdentifier(`phone-number-otp-${PHONE}`)).toStrictEqual(
      {
        phone: PHONE,
        purpose: "sign_up",
      }
    );
    expect(
      parseLoginCodeIdentifier(`phone-number-reset-${PHONE}`)
    ).toStrictEqual({
      phone: PHONE,
      purpose: "password_reset",
    });
  });

  it("round-trips what loginCodeIdentifier writes", () => {
    for (const purpose of ["sign_up", "password_reset"] as const) {
      expect(
        parseLoginCodeIdentifier(loginCodeIdentifier(PHONE, purpose))
      ).toStrictEqual({ phone: PHONE, purpose });
    }
  });

  it("answers null for an identifier no login code uses", () => {
    for (const identifier of [
      "",
      "user@example.com",
      "reset-password:abc123",
      "phone-number-otp-",
      "phone-number-reset-12025550101",
      PHONE,
      `${PHONE}-request-password-reset`,
      `${PHONE}-change-email`,
    ]) {
      expect(parseLoginCodeIdentifier(identifier), identifier).toBeNull();
    }
  });
});

describe(parseLoginCodeValue, () => {
  it("reads the wrong tries and never the code", () => {
    expect(parseLoginCodeValue("482913:0")).toStrictEqual({ triesUsed: 0 });
    expect(parseLoginCodeValue("012345:2")).toStrictEqual({ triesUsed: 2 });
  });

  it("answers null for any other shape", () => {
    for (const value of [
      "",
      "482913",
      "482913:",
      ":1",
      "48a913:0",
      "$2b$hash",
    ]) {
      expect(parseLoginCodeValue(value), value).toBeNull();
    }
  });
});

describe(liveTriesLeft, () => {
  const fresh = { expiresAt: new Date(NOW.getTime() + 5 * MINUTE) };

  it("answers the tries left on a code in its life", () => {
    expect(liveTriesLeft({ ...fresh, value: "482913:0" }, RULES, NOW)).toBe(3);
    expect(liveTriesLeft({ ...fresh, value: "482913:1" }, RULES, LATER)).toBe(
      2
    );
  });

  it("answers null once every try is spent", () => {
    expect(
      liveTriesLeft({ ...fresh, value: "482913:3" }, RULES, NOW)
    ).toBeNull();
  });

  it("answers null past expiresAt, and still holds the code at expiresAt", () => {
    const row = { expiresAt: NOW, value: "482913:0" };

    expect(liveTriesLeft(row, RULES, NOW)).toBe(3);
    expect(liveTriesLeft(row, RULES, new Date(NOW.getTime() + 1))).toBeNull();
  });

  it("answers null for a value of another shape", () => {
    expect(liveTriesLeft({ ...fresh, value: "hashed" }, RULES, NOW)).toBeNull();
  });
});

describe(loginCodeState, () => {
  it("is live while the code has tries left", () => {
    expect(loginCodeState(NOW, 2, RULES, LATER)).toBe("live");
  });

  it("is ended for a gone code inside a code's life", () => {
    expect(loginCodeState(NOW, null, RULES, LATER)).toBe("ended");
    expect(
      loginCodeState(NOW, null, RULES, new Date(NOW.getTime() + 5 * MINUTE))
    ).toBe("ended");
  });

  it("is expired for a gone code past a code's life", () => {
    expect(
      loginCodeState(NOW, null, RULES, new Date(NOW.getTime() + 5 * MINUTE + 1))
    ).toBe("expired");
  });
});
