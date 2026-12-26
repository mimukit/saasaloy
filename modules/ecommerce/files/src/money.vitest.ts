// Tests for the money helpers.

import { describe, expect, it } from "vitest";
import { EcommerceError } from "./errors";
import {
  addMinor,
  assertCurrency,
  assertMinor,
  formatMoney,
  formatPrice,
  fromMinor,
  isCurrencyCode,
  minorExponent,
  multiplyMinor,
  toMinor,
} from "./money";

function code(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    expect.assert(error instanceof EcommerceError, String(error));

    return error.code;
  }
  return undefined;
}

describe("currency codes", () => {
  it("accepts three upper-case letters", () => {
    expect(isCurrencyCode("BDT")).toBeTruthy();
    expect(isCurrencyCode("USD")).toBeTruthy();
  });

  it("refuses lower case, the wrong length and other text", () => {
    for (const value of ["bdt", "BD", "BDTT", "", "৳", 12]) {
      expect(isCurrencyCode(value), String(value)).toBeFalsy();
    }

    expect(code(() => assertCurrency("taka"))).toBe("invalid_currency");
  });

  it("knows the minor unit of BDT, JPY and KWD", () => {
    expect(minorExponent("BDT")).toBe(2);
    expect(minorExponent("USD")).toBe(2);
    expect(minorExponent("JPY")).toBe(0);
    expect(minorExponent("KWD")).toBe(3);
  });
});

describe("minor units", () => {
  it("accepts a non-negative safe integer", () => {
    expect(assertMinor(0)).toBe(0);
    expect(assertMinor(125_050)).toBe(125_050);
  });

  it("refuses a fraction, a negative, NaN and an unsafe integer", () => {
    for (const value of [1.5, -1, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(
        code(() => assertMinor(value)),
        String(value)
      ).toBe("invalid_amount");
    }
  });

  it("converts a decimal string to minor units without float error", () => {
    expect(toMinor("1250.50", "BDT")).toBe(125_050);
    expect(toMinor("0.29", "USD")).toBe(29);
    expect(toMinor("1250", "BDT")).toBe(125_000);
    expect(toMinor("1250.5", "BDT")).toBe(125_050);
    expect(toMinor("500", "JPY")).toBe(500);
    expect(toMinor("1.234", "KWD")).toBe(1234);
  });

  it("refuses more decimals than the currency has, and text", () => {
    expect(code(() => toMinor("1.234", "BDT"))).toBe("invalid_amount");
    expect(code(() => toMinor("1.5", "JPY"))).toBe("invalid_amount");

    for (const value of ["", "abc", "-5", "1,000", "1e3"]) {
      expect(
        code(() => toMinor(value, "BDT")),
        value
      ).toBe("invalid_amount");
    }
  });

  it("converts minor units back to a fixed decimal string", () => {
    expect(fromMinor(125_050, "BDT")).toBe("1250.50");
    expect(fromMinor(5, "BDT")).toBe("0.05");
    expect(fromMinor(500, "JPY")).toBe("500");
    expect(fromMinor(1234, "KWD")).toBe("1.234");
  });

  it("round-trips through toMinor and fromMinor", () => {
    for (const amount of [0, 1, 99, 100, 125_050, 9_999_999]) {
      expect(toMinor(fromMinor(amount, "BDT"), "BDT")).toBe(amount);
    }
  });
});

describe("arithmetic", () => {
  it("adds and multiplies integers", () => {
    expect(addMinor(100, 250, 5)).toBe(355);
    expect(addMinor()).toBe(0);
    expect(multiplyMinor(125_050, 3)).toBe(375_150);
  });

  it("refuses a bad quantity", () => {
    for (const quantity of [-1, 1.5, Number.NaN]) {
      expect(
        code(() => multiplyMinor(100, quantity)),
        String(quantity)
      ).toBe("invalid_quantity");
    }
  });

  it("refuses a result past the safe integer range", () => {
    expect(code(() => multiplyMinor(Number.MAX_SAFE_INTEGER, 2))).toBe(
      "invalid_amount"
    );
    expect(code(() => addMinor(Number.MAX_SAFE_INTEGER, 1))).toBe(
      "invalid_amount"
    );
  });
});

describe(formatMoney, () => {
  it("formats with the currency and its own decimals", () => {
    expect(formatMoney(125_050, "USD", "en-US")).toBe("$1,250.50");
    expect(formatMoney(500, "JPY", "en-US")).toBe("¥500");
  });

  it("formats BDT", () => {
    const text = formatMoney(125_050, "BDT", "en-US");

    expect(text).toMatch(/1,250\.50/);
    expect(text).toMatch(/BDT|৳/);
  });
});

describe(formatPrice, () => {
  it("shows the narrow sign and no decimals on a whole amount", () => {
    expect(formatPrice(145_000, "BDT", "en")).toBe("৳1,450");
    expect(formatPrice(0, "BDT", "en")).toBe("৳0");
    expect(formatPrice(125_000, "USD", "en-US")).toBe("$1,250");
  });

  it("keeps the currency's own decimals when the amount has a fraction", () => {
    expect(formatPrice(145_050, "BDT", "en")).toBe("৳1,450.50");
    expect(formatPrice(145_005, "BDT", "en")).toBe("৳1,450.05");
    expect(formatPrice(990, "JPY", "en")).toBe("¥990");
  });
});
