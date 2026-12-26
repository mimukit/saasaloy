import { describe, expect, it } from "vitest";

import {
  LOGIN_CODE_WINDOW_SECONDS,
  loginCodeLimitApplies,
  loginCodeRefusal,
  maskPhone,
  phoneKeyPart,
} from "./auth-phone-rules";

const LIMITS = { codesPerHour: 5, resendSeconds: 60 };

describe(loginCodeRefusal, () => {
  it("lets the first code of the hour go", () => {
    expect(
      loginCodeRefusal({ inHour: 0, inResendWindow: 0 }, LIMITS)
    ).toBeNull();
  });

  it("refuses a second code inside the resend wait", () => {
    expect(
      loginCodeRefusal({ inHour: 1, inResendWindow: 1 }, LIMITS)
        ?.retryAfterSeconds
    ).toBe(60);
  });

  it("refuses once the hour's codes are spent, and not one code before", () => {
    expect(
      loginCodeRefusal({ inHour: 5, inResendWindow: 0 }, LIMITS)
        ?.retryAfterSeconds
    ).toBe(LOGIN_CODE_WINDOW_SECONDS);
    expect(
      loginCodeRefusal({ inHour: 4, inResendWindow: 0 }, LIMITS)
    ).toBeNull();
  });

  it("reads the wait from the limits it is given", () => {
    expect(
      loginCodeRefusal(
        { inHour: 1, inResendWindow: 1 },
        { codesPerHour: 5, resendSeconds: 90 }
      )?.retryAfterSeconds
    ).toBe(90);
  });
});

describe(loginCodeLimitApplies, () => {
  it("skips the limit under the console provider", () => {
    expect(loginCodeLimitApplies("console")).toBeFalsy();
  });

  it("keeps the limit for a gateway, and when the provider is unset", () => {
    expect(loginCodeLimitApplies("khudebarta")).toBeTruthy();

    const { SMS_PROVIDER: unset }: Record<string, string | undefined> = {};

    expect(loginCodeLimitApplies(unset)).toBeTruthy();
  });
});

describe(maskPhone, () => {
  it("keeps the last four digits of an E.164 number", () => {
    expect(maskPhone("+12025550101")).toBe("…0101");
  });

  it("drops what is not a digit before it counts", () => {
    expect(maskPhone("+1 202 555 01-01")).toBe("…0101");
  });

  it("keeps a short value as it is", () => {
    expect(maskPhone("12")).toBe("…12");
  });
});

describe(phoneKeyPart, () => {
  it("keeps the digits only, so no `:` reaches the key", () => {
    expect(phoneKeyPart("+1:202:555")).toBe("1202555");
  });

  it("caps the part at 20 digits", () => {
    expect(phoneKeyPart("1".repeat(30))).toBe("1".repeat(20));
  });

  it("names a missing number `none`", () => {
    expect(phoneKeyPart(null)).toBe("none");
    expect(phoneKeyPart("abc")).toBe("none");
  });
});
