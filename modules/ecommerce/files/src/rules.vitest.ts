// Tests for the catalog, stock and cart rules the repositories apply.

import { describe, expect, it } from "vitest";
import { EcommerceError } from "./errors";
import {
  assertProductActivatable,
  assertVariantActivatable,
  availableStock,
  holdExpiry,
  isLiveReservation,
  mergedQuantity,
  shortLineMessage,
} from "./rules";

function code(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    expect.assert(error instanceof EcommerceError, String(error));

    return error.code;
  }
  return undefined;
}

const NOW = new Date("2026-11-17T10:00:00.000Z");
const HOUR = 3_600_000;

describe(assertVariantActivatable, () => {
  it("passes a variant with a price in the store currency", () => {
    expect(() =>
      assertVariantActivatable([{ currency: "BDT", amount: 1000 }], "BDT")
    ).not.toThrow();
  });

  it("refuses a variant with no price, or only another currency", () => {
    expect(code(() => assertVariantActivatable([], "BDT"))).toBe(
      "no_store_price"
    );
    expect(
      code(() =>
        assertVariantActivatable([{ currency: "USD", amount: 1000 }], "BDT")
      )
    ).toBe("no_store_price");
  });
});

describe(assertProductActivatable, () => {
  it("passes a product with one active variant", () => {
    expect(() =>
      assertProductActivatable([{ active: false }, { active: true }])
    ).not.toThrow();
  });

  it("refuses a product whose variants are all inactive, or has none", () => {
    expect(code(() => assertProductActivatable([{ active: false }]))).toBe(
      "no_active_variant"
    );
    expect(code(() => assertProductActivatable([]))).toBe("no_active_variant");
  });
});

describe(isLiveReservation, () => {
  it("counts a hold with no expiry and a hold that ends later", () => {
    expect(isLiveReservation({ expiresAt: null }, NOW)).toBeTruthy();
    expect(
      isLiveReservation({ expiresAt: new Date(NOW.getTime() + 1) }, NOW)
    ).toBeTruthy();
  });

  it("drops a hold that ended, at the instant it ends too", () => {
    expect(isLiveReservation({ expiresAt: NOW }, NOW)).toBeFalsy();
    expect(
      isLiveReservation({ expiresAt: new Date(NOW.getTime() - HOUR) }, NOW)
    ).toBeFalsy();
  });
});

describe(availableStock, () => {
  it("subtracts live holds from on hand and ignores expired ones", () => {
    const holds = [
      { quantity: 2, expiresAt: null },
      { quantity: 1, expiresAt: new Date(NOW.getTime() + HOUR) },
      { quantity: 5, expiresAt: new Date(NOW.getTime() - HOUR) },
    ];

    expect(availableStock(10, holds, NOW)).toBe(7);
  });

  it("never goes below zero", () => {
    expect(availableStock(1, [{ quantity: 3, expiresAt: null }], NOW)).toBe(0);
  });
});

describe(holdExpiry, () => {
  it("gives a timed hold now plus the lifetime", () => {
    expect(holdExpiry("timed", NOW, 24)).toStrictEqual(
      new Date(NOW.getTime() + 24 * HOUR)
    );
  });

  it("gives a held-until-shipped hold no expiry", () => {
    expect(holdExpiry("untimed", NOW, 24)).toBeNull();
  });
});

describe(mergedQuantity, () => {
  it("adds the guest quantity to the user's", () => {
    expect(mergedQuantity(1, 2, 10)).toBe(3);
  });

  it("caps the sum at the available stock", () => {
    expect(mergedQuantity(2, 3, 4)).toBe(4);
    expect(mergedQuantity(0, 3, 0)).toBe(0);
  });
});

describe(shortLineMessage, () => {
  const line = {
    available: 3,
    productTitle: "Cotton tee",
    quantity: 2,
    variantTitle: "",
  };

  it("answers null when every line fits", () => {
    expect(shortLineMessage([line])).toBeNull();
    expect(shortLineMessage([])).toBeNull();
  });

  it("names a sold-out line by product and variant", () => {
    expect(
      shortLineMessage([
        line,
        { ...line, available: 0, variantTitle: "Red / M" },
      ])
    ).toBe(
      "Cotton tee (Red / M) sold out while you checked out. Remove it from the cart to place the order."
    );
  });

  it("says how many are left when some are", () => {
    expect(shortLineMessage([{ ...line, available: 1 }])).toBe(
      "Only 1 of Cotton tee left. Lower the quantity in the cart to place the order."
    );
  });
});
