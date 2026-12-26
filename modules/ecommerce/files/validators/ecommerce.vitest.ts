// Tests for the ecommerce request bodies and queries.

import { describe, expect, it } from "vitest";
import { ORDER_STATUSES } from "../../ecommerce/src/status";
import {
  addressInput,
  cartItemInput,
  cartItemUpdateInput,
  checkoutInput,
  currencyCode,
  ECOMMERCE_ORDER_STATUSES,
  manualOrderInput,
  minorAmount,
  orderListQuery,
  orderStatusInput,
  productInput,
  productListQuery,
  productOptionsInput,
  shippingZoneInput,
  shopPhone,
  stockAdjustInput,
  variantInput,
} from "./ecommerce";

const ADDRESS = {
  name: "Rahim",
  phone: "01712345678",
  line1: "House 12, Road 7",
  city: "Dhaka",
};

describe("the order status list", () => {
  it("matches @repo/ecommerce's ORDER_STATUSES", () => {
    expect([...ECOMMERCE_ORDER_STATUSES]).toStrictEqual([...ORDER_STATUSES]);
  });
});

describe("money", () => {
  it("takes a whole non-negative amount and refuses a fraction", () => {
    expect(minorAmount.safeParse(125_050).success).toBeTruthy();
    expect(minorAmount.safeParse(1.5).success).toBeFalsy();
    expect(minorAmount.safeParse(-1).success).toBeFalsy();
  });

  it("takes an ISO 4217 code only", () => {
    expect(currencyCode.safeParse("BDT").success).toBeTruthy();
    expect(currencyCode.safeParse("bdt").success).toBeFalsy();
  });
});

describe("the shopPhone schema", () => {
  it("normalizes a Bangladeshi mobile and keeps another E.164 number", () => {
    expect(shopPhone.parse("017-1234 5678")).toBe("+8801712345678");
    expect(shopPhone.parse("+447911123456")).toBe("+447911123456");
  });

  it("refuses text and a short number", () => {
    expect(shopPhone.safeParse("call me").success).toBeFalsy();
    expect(shopPhone.safeParse("12345").success).toBeFalsy();
  });
});

describe("the productInput schema", () => {
  it("takes a title and slug, and defaults the rest", () => {
    expect(productInput.parse({ title: "Tee", slug: "tee" })).toStrictEqual({
      categoryId: null,
      description: null,
      slug: "tee",
      title: "Tee",
    });
  });

  it("refuses a blank title and a bad slug", () => {
    expect(
      productInput.safeParse({ title: " ", slug: "tee" }).success
    ).toBeFalsy();
    expect(
      productInput.safeParse({ title: "Tee", slug: "Cotton Tee" }).success
    ).toBeFalsy();
  });
});

describe("the productOptionsInput schema", () => {
  it("takes up to three options with distinct values", () => {
    const body = {
      options: [
        { name: "Size", values: ["S", "M"] },
        { name: "Colour", values: ["Red"] },
      ],
    };

    expect(productOptionsInput.safeParse(body).success).toBeTruthy();
  });

  it("refuses a repeated value, a repeated name and a fourth option", () => {
    for (const options of [
      [{ name: "Size", values: ["S", "S"] }],
      [
        { name: "Size", values: ["S"] },
        { name: "size", values: ["M"] },
      ],
      ["A", "B", "C", "D"].map((name) => ({ name, values: ["x"] })),
    ]) {
      expect(productOptionsInput.safeParse({ options }).success).toBeFalsy();
    }
  });
});

describe("variantInput and stockAdjustInput", () => {
  it("lets a variant be unpriced", () => {
    expect(
      variantInput.safeParse({ price: null, active: false }).success
    ).toBeTruthy();
  });

  it("takes a delta or an on-hand count, never a zero delta", () => {
    expect(stockAdjustInput.safeParse({ delta: -2 }).success).toBeTruthy();
    expect(stockAdjustInput.safeParse({ onHand: 10 }).success).toBeTruthy();
    expect(stockAdjustInput.safeParse({ delta: 0 }).success).toBeFalsy();
    expect(stockAdjustInput.safeParse({ onHand: -1 }).success).toBeFalsy();
  });
});

describe("cart bodies", () => {
  it("takes a quantity of one or more to add, zero to remove", () => {
    expect(
      cartItemInput.safeParse({ variantId: "v1", quantity: 1 }).success
    ).toBeTruthy();
    expect(
      cartItemInput.safeParse({ variantId: "v1", quantity: 0 }).success
    ).toBeFalsy();
    expect(cartItemUpdateInput.safeParse({ quantity: 0 }).success).toBeTruthy();
  });

  it("drops a price the browser sends", () => {
    const body = cartItemInput.parse({
      variantId: "v1",
      quantity: 1,
      price: 1,
    });

    expect("price" in body).toBeFalsy();
  });
});

describe("the checkoutInput schema", () => {
  it("takes a new address or a saved one, not both and not neither", () => {
    const base = { zoneId: "z1", paymentMethod: "cod" };

    expect(
      checkoutInput.safeParse({ ...base, address: ADDRESS }).success
    ).toBeTruthy();
    expect(
      checkoutInput.safeParse({ ...base, addressId: "a1" }).success
    ).toBeTruthy();
    expect(checkoutInput.safeParse(base).success).toBeFalsy();
    expect(
      checkoutInput.safeParse({ ...base, addressId: "a1", address: ADDRESS })
        .success
    ).toBeFalsy();
  });

  it("strips any total, price or line the browser sends", () => {
    const body = checkoutInput.parse({
      zoneId: "z1",
      paymentMethod: "cod",
      address: ADDRESS,
      total: 1,
      lines: [{ variantId: "v1", unitPrice: 1 }],
    });

    expect("total" in body).toBeFalsy();
    expect("lines" in body).toBeFalsy();
  });
});

describe("the addressInput schema", () => {
  it("normalizes the phone and defaults the country to BD", () => {
    const address = addressInput.parse(ADDRESS);

    expect(address.phone).toBe("+8801712345678");
    expect(address.country).toBe("BD");
  });
});

describe("the manualOrderInput schema", () => {
  it("takes lines with no price and drops a sent price", () => {
    const body = manualOrderInput.parse({
      phone: "01712345678",
      name: "Rahim",
      lines: [{ variantId: "v1", quantity: 2, unitPrice: 1 }],
      address: ADDRESS,
      zoneId: "z1",
      paymentMethod: "cod",
    });

    expect(body.lines).toStrictEqual([{ variantId: "v1", quantity: 2 }]);
  });

  it("refuses an order with no lines", () => {
    expect(
      manualOrderInput.safeParse({
        phone: "01712345678",
        name: "Rahim",
        lines: [],
        address: ADDRESS,
        zoneId: "z1",
        paymentMethod: "cod",
      }).success
    ).toBeFalsy();
  });
});

describe("orderStatusInput and orderListQuery", () => {
  it("refuses placed as a target and defaults restock to true", () => {
    expect(
      orderStatusInput.safeParse({ status: "placed" }).success
    ).toBeFalsy();
    expect(orderStatusInput.parse({ status: "returned" }).restock).toBeTruthy();
  });

  it("reads the status filter and the COD flag from a query", () => {
    expect(
      orderListQuery.parse({ status: "placed", cod: "true" })
    ).toStrictEqual({
      cod: true,
      page: 1,
      status: "placed",
    });
    expect(orderListQuery.safeParse({ status: "paid" }).success).toBeFalsy();
  });
});

describe("the productListQuery schema", () => {
  it("sorts newest first unless asked, and takes the two price orders", () => {
    expect(productListQuery.parse({}).sort).toBe("newest");
    expect(productListQuery.parse({ sort: "price_asc" }).sort).toBe(
      "price_asc"
    );
    expect(productListQuery.parse({ sort: "price_desc" }).sort).toBe(
      "price_desc"
    );
  });

  it("refuses any other order", () => {
    expect(productListQuery.safeParse({ sort: "title" }).success).toBeFalsy();
  });
});

describe("the shippingZoneInput schema", () => {
  it("takes a name and a whole rate", () => {
    expect(
      shippingZoneInput.safeParse({ name: "Inside Dhaka", rate: 6000 }).success
    ).toBeTruthy();
    expect(
      shippingZoneInput.safeParse({ name: "Inside Dhaka", rate: 60.5 }).success
    ).toBeFalsy();
  });
});
