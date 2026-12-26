// Tests for the order number and the buyer SMS text.

import { describe, expect, it } from "vitest";
import { fillOrderMessage, formatOrderNumber } from "./notify";

describe(formatOrderNumber, () => {
  it("puts the prefix before the sequence number", () => {
    expect(formatOrderNumber("ORD-", 1001)).toBe("ORD-1001");
  });

  it("takes an empty prefix", () => {
    expect(formatOrderNumber("", 1001)).toBe("1001");
  });
});

describe(fillOrderMessage, () => {
  it("fills every placeholder, each as often as it appears", () => {
    expect(
      fillOrderMessage("{shopName}: {orderNumber} is on its way. {shopName}", {
        orderNumber: "ORD-1001",
        shopName: "Shop",
      })
    ).toBe("Shop: ORD-1001 is on its way. Shop");
  });

  it("leaves an unknown placeholder as written", () => {
    expect(
      fillOrderMessage("{orderNumber} {name}", {
        orderNumber: "ORD-1",
        shopName: "Shop",
      })
    ).toBe("ORD-1 {name}");
  });
});
