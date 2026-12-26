import { describe, expect, it } from "vitest";

import { isAllowedPhone, placeholderEmail, toE164 } from "./phone-rules";

describe(placeholderEmail, () => {
  it("keeps the digits under the reserved .invalid domain", () => {
    expect(placeholderEmail("+8801712345678")).toBe(
      "8801712345678@phone.invalid"
    );
  });
});

describe(toE164, () => {
  it("keeps a number typed with a plus and drops the separators", () => {
    expect(toE164(" +1 (202) 555-0101 ")).toBe("+12025550101");
  });

  it("reads a leading 00 as the plus", () => {
    expect(toE164("00447700900123")).toBe("+447700900123");
  });

  it("swaps a leading 0 for the default country code", () => {
    expect(toE164("01712-345678", "+880")).toBe("+8801712345678");
  });

  it("refuses a leading 0 when no default country code is set", () => {
    expect(toE164("01712345678")).toBeNull();
  });

  it("refuses a number with no plus and no leading 0", () => {
    expect(toE164("2025550101", "+1")).toBeNull();
  });

  it("refuses letters and a number too short for E.164", () => {
    expect(toE164("+1202555abcd")).toBeNull();
    expect(toE164("+12345")).toBeNull();
  });
});

describe(isAllowedPhone, () => {
  it("allows every E.164 number when the list is empty", () => {
    expect(isAllowedPhone("+447700900123", [])).toBeTruthy();
  });

  it("refuses a number that is not E.164", () => {
    expect(isAllowedPhone("12025550101", [])).toBeFalsy();
    expect(isAllowedPhone("+02025550101", [])).toBeFalsy();
    expect(isAllowedPhone("+1202555010112345", [])).toBeFalsy();
  });

  it("allows only the listed prefixes when the list is set", () => {
    expect(isAllowedPhone("+8801712345678", ["+880"])).toBeTruthy();
    expect(isAllowedPhone("+447700900123", ["+880", "+1"])).toBeFalsy();
  });
});
