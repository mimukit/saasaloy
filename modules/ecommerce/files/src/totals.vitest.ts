// Tests for the cart and order totals.

import { describe, expect, it } from "vitest";
import { EcommerceError } from "./errors";
import { cartTotals, lineTotal, orderTotals } from "./totals";

function code(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    expect.assert(error instanceof EcommerceError, String(error));

    return error.code;
  }
  return undefined;
}

const shirt = { unitPrice: 125_000, quantity: 2, currency: "BDT" };
const mug = { unitPrice: 45_050, quantity: 1, currency: "BDT" };

describe(lineTotal, () => {
  it("multiplies the unit price by the quantity", () => {
    expect(lineTotal(shirt)).toBe(250_000);
  });

  it("refuses a zero or fractional quantity", () => {
    expect(code(() => lineTotal({ ...shirt, quantity: 0 }))).toBe(
      "invalid_quantity"
    );
    expect(code(() => lineTotal({ ...shirt, quantity: 1.5 }))).toBe(
      "invalid_quantity"
    );
  });
});

describe(cartTotals, () => {
  it("sums the lines and counts the items", () => {
    expect(cartTotals([shirt, mug], "BDT")).toStrictEqual({
      currency: "BDT",
      itemCount: 3,
      subtotal: 295_050,
    });
  });

  it("gives an empty cart a zero subtotal", () => {
    expect(cartTotals([], "BDT")).toStrictEqual({
      currency: "BDT",
      itemCount: 0,
      subtotal: 0,
    });
  });

  it("refuses a line in another currency", () => {
    expect(
      code(() => cartTotals([shirt, { ...mug, currency: "USD" }], "BDT"))
    ).toBe("currency_mismatch");
  });
});

describe(orderTotals, () => {
  it("adds the shipping rate to the subtotal", () => {
    expect(
      orderTotals({ currency: "BDT", lines: [shirt, mug], shipping: 6000 })
    ).toStrictEqual({
      currency: "BDT",
      itemCount: 3,
      shipping: 6000,
      subtotal: 295_050,
      total: 301_050,
    });
  });

  it("refuses an order with no lines", () => {
    expect(
      code(() => orderTotals({ currency: "BDT", lines: [], shipping: 0 }))
    ).toBe("empty_order");
  });

  it("refuses a negative or fractional shipping rate", () => {
    for (const shipping of [-1, 0.5]) {
      expect(
        code(() => orderTotals({ currency: "BDT", lines: [mug], shipping })),
        String(shipping)
      ).toBe("invalid_amount");
    }
  });
});
