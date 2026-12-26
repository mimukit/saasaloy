// Tests for the storefront client and its page helpers.

import { describe, expect, it } from "vitest";
import {
  addressLines,
  cartLineNotice,
  createShopClient,
  initialSelection,
  itemsText,
  methodPreview,
  orderPath,
  orderTrack,
  priceFrom,
  productPath,
  ShopClientError,
  shopDate,
  valueState,
  variantFor,
} from "./client";
import type { ShopProduct } from "./client";

const PRODUCT: ShopProduct = {
  categoryId: null,
  currency: "BDT",
  descriptionHtml: "",
  id: "p1",
  images: [],
  options: [
    {
      id: "colour",
      name: "Colour",
      values: [
        { id: "maroon", value: "Maroon" },
        { id: "indigo", value: "Indigo" },
      ],
    },
    {
      id: "size",
      name: "Size",
      values: [
        { id: "m", value: "M" },
        { id: "xl", value: "XL" },
      ],
    },
  ],
  slug: "kurti",
  title: "Kurti",
  variants: [
    variant("v1", ["maroon", "m"], 0),
    variant("v2", ["maroon", "xl"], 3),
    variant("v3", ["indigo", "m"], 2),
  ],
};

function variant(id: string, values: string[], available: number) {
  return {
    available,
    id,
    optionValueIds: values,
    price: 185_000,
    sku: null,
    title: values.join(" / "),
  };
}

describe(variantFor, () => {
  it("finds the variant whose values match the selection, in any order", () => {
    expect(variantFor(PRODUCT, { colour: "maroon", size: "xl" })?.id).toBe(
      "v2"
    );
    expect(variantFor(PRODUCT, { size: "m", colour: "indigo" })?.id).toBe("v3");
  });

  it("answers undefined for a combination no variant sells or a half selection", () => {
    expect(
      variantFor(PRODUCT, { colour: "indigo", size: "xl" })
    ).toBeUndefined();
    expect(variantFor(PRODUCT, { colour: "maroon" })).toBeUndefined();
  });

  it("takes the one variant of a product with no options", () => {
    const plain = {
      ...PRODUCT,
      options: [],
      variants: [variant("only", [], 4)],
    };

    expect(variantFor(plain, {})?.id).toBe("only");
  });
});

describe(valueState, () => {
  it("tells a value in stock from one sold out and one no variant sells", () => {
    const picked = { colour: "maroon", size: "xl" };

    expect(valueState(PRODUCT, picked, "size", "xl")).toBe("available");
    expect(valueState(PRODUCT, picked, "size", "m")).toBe("sold_out");
    expect(
      valueState(PRODUCT, { colour: "indigo", size: "m" }, "size", "xl")
    ).toBe("missing");
  });
});

describe(initialSelection, () => {
  it("starts on the first variant with stock", () => {
    expect(initialSelection(PRODUCT)).toStrictEqual({
      colour: "maroon",
      size: "xl",
    });
  });

  it("falls back to the first variant when nothing is in stock", () => {
    const empty = {
      ...PRODUCT,
      variants: PRODUCT.variants.map((row) => ({ ...row, available: 0 })),
    };

    expect(initialSelection(empty)).toStrictEqual({
      colour: "maroon",
      size: "m",
    });
  });
});

describe(priceFrom, () => {
  it("says From only when the variants differ in price", () => {
    expect(priceFrom({ maxPrice: 200, minPrice: 100 })).toStrictEqual({
      amount: 100,
      from: true,
    });
    expect(priceFrom({ maxPrice: 100, minPrice: 100 })).toStrictEqual({
      amount: 100,
      from: false,
    });
    expect(priceFrom({ maxPrice: null, minPrice: null })).toBeNull();
  });
});

describe(addressLines, () => {
  it("keeps every part apart with a comma or a line, never run together", () => {
    expect(
      addressLines({
        area: "Dhanmondi",
        city: "Dhaka",
        line1: "House 12, Road 5",
        line2: null,
        postalCode: "1209",
      })
    ).toStrictEqual(["House 12, Road 5", "Dhanmondi, Dhaka 1209"]);
    expect(
      addressLines({ city: "Sylhet", line1: "Zindabazar", line2: "Flat 3B" })
    ).toStrictEqual(["Zindabazar", "Flat 3B", "Sylhet"]);
  });

  it("skips blank parts", () => {
    expect(
      addressLines({ area: "  ", city: "Khulna", line1: "Road 1" })
    ).toStrictEqual(["Road 1", "Khulna"]);
  });
});

describe(cartLineNotice, () => {
  it("names a line above the stock, one no longer sold, and a sold out one", () => {
    expect(cartLineNotice({ available: 2, forSale: true, quantity: 3 })).toBe(
      "Only 2 left. Lower the quantity to 2 to check out."
    );
    expect(cartLineNotice({ available: 0, forSale: true, quantity: 1 })).toBe(
      "Sold out. Remove it to check out."
    );
    expect(cartLineNotice({ available: 5, forSale: false, quantity: 1 })).toBe(
      "No longer for sale. Remove it to check out."
    );
    expect(
      cartLineNotice({ available: 5, forSale: true, quantity: 1 })
    ).toBeNull();
  });
});

describe(orderTrack, () => {
  it("marks the steps up to the status done and the status current", () => {
    expect(
      orderTrack("shipped").map((step) => [step.status, step.state])
    ).toStrictEqual([
      ["placed", "done"],
      ["confirmed", "done"],
      ["shipped", "current"],
      ["delivered", "todo"],
    ]);
  });

  it("shows no track for a cancelled or returned order", () => {
    expect(orderTrack("cancelled")).toStrictEqual([]);
    expect(orderTrack("returned")).toStrictEqual([]);
  });
});

describe(methodPreview, () => {
  function wallet(kind: string) {
    return {
      account: { kind, label: `bKash ${kind}`, number: "01712000000" },
      id: "bkash",
      label: "bKash",
    };
  }

  it("tells a personal wallet's payer to use Send Money", () => {
    expect(methodPreview(wallet("personal"), "৳3,610")).toBe(
      "Send ৳3,610 to the bKash personal number 01712000000 with Send Money, then enter the transaction ID on the next page."
    );
  });

  it("tells a merchant wallet's payer to use Make Payment", () => {
    expect(methodPreview(wallet("merchant"), "৳3,610")).toBe(
      "Send ৳3,610 to the bKash merchant number 01712000000 with Make Payment, then enter the transaction ID on the next page."
    );
  });

  it("sends an agent wallet's payer to the agent's counter", () => {
    expect(methodPreview(wallet("agent"), "৳3,610")).toBe(
      "Pay ৳3,610 at the counter of the bKash agent number 01712000000, then enter the transaction ID on the next page."
    );
  });

  it("names the bank account for a transfer", () => {
    expect(
      methodPreview(
        {
          account: { kind: "bank", label: "City Bank", number: "1501 2345" },
          id: "bank",
          label: "Bank transfer",
        },
        "৳500"
      )
    ).toBe(
      "Transfer ৳500 to City Bank account 1501 2345, then enter the transfer reference on the next page."
    );
  });

  it("answers null for a method with no account", () => {
    expect(
      methodPreview(
        { account: null, id: "cod", label: "Cash on delivery" },
        "৳1"
      )
    ).toBeNull();
  });
});

describe("paths and words", () => {
  it("builds paths under the base path", () => {
    expect(productPath("/shop", "jamdani saree")).toBe("/shop/jamdani%20saree");
    expect(orderPath("/shop/", 1042)).toBe("/shop/orders/1042");
  });

  it("counts items", () => {
    expect(itemsText(1)).toBe("1 item");
    expect(itemsText(3)).toBe("3 items");
  });

  it("formats a date with the day, the short month and the year apart", () => {
    const text = shopDate("2026-11-16T09:20:00.000Z", "en-GB", "Asia/Dhaka");

    expect(text).toBe("16 Nov 2026");

    const withTime = shopDate(
      "2026-11-16T09:20:00.000Z",
      "en-GB",
      "Asia/Dhaka",
      {
        time: true,
      }
    );

    expect(withTime).toBe("16 Nov 2026, 15:20");
  });
});

describe(createShopClient, () => {
  function fakeFetch(reply: (url: string, init: RequestInit) => Response): {
    calls: { url: string; init: RequestInit }[];
    fetch: typeof fetch;
  } {
    const calls: { url: string; init: RequestInit }[] = [];
    return {
      calls,
      fetch: (input, init = {}) => {
        const url = String(input);
        calls.push({ init, url });
        return Promise.resolve(reply(url, init));
      },
    };
  }

  it("refuses to start with no api origin", () => {
    expect(() => createShopClient({ apiUrl: "" })).toThrow(/PUBLIC_API_URL/);
  });

  it("sends the session cookie and json, under /shop on the api origin", async () => {
    const fake = fakeFetch(() =>
      Response.json({ currency: "BDT", lines: [] }, { status: 200 })
    );
    const client = createShopClient({
      apiUrl: "http://localhost:4000/",
      fetch: fake.fetch,
    });

    await client.addToCart("v1", 2);

    const [call] = fake.calls;

    expect(call?.url).toBe("http://localhost:4000/shop/cart/items");
    expect(call?.init.method).toBe("POST");
    expect(call?.init.credentials).toBe("include");
    expect(call?.init.body).toBe(
      JSON.stringify({ quantity: 2, variantId: "v1" })
    );
  });

  it("reads the catalog query and encodes a slug", async () => {
    const fake = fakeFetch(() => Response.json({}, { status: 200 }));
    const client = createShopClient({
      apiUrl: "http://api.test",
      fetch: fake.fetch,
    });

    await client.products({ category: "home", page: 2 });
    await client.product("a b");
    await client.products({ sort: "price_asc" });
    await client.products({ sort: "newest" });

    expect(fake.calls[0]?.url).toBe(
      "http://api.test/shop/products?page=2&category=home"
    );
    expect(fake.calls[2]?.url).toBe(
      "http://api.test/shop/products?page=1&sort=price_asc"
    );
    // The default order travels as no parameter, so the address stays short.
    expect(fake.calls[3]?.url).toBe("http://api.test/shop/products?page=1");
    expect(fake.calls[1]?.url).toBe("http://api.test/shop/products/a%20b");
  });

  it("answers null for a product the api does not sell", async () => {
    const fake = fakeFetch(() =>
      Response.json(
        { error: { code: "not_found", message: "No such product." } },
        { status: 404 }
      )
    );
    const client = createShopClient({
      apiUrl: "http://api.test",
      fetch: fake.fetch,
    });

    await expect(client.product("gone")).resolves.toBeNull();
  });

  it("throws the api's code and message on a refusal", async () => {
    const fake = fakeFetch(() =>
      Response.json(
        { error: { code: "out_of_stock", message: "Only 1 left." } },
        { status: 409 }
      )
    );
    const client = createShopClient({
      apiUrl: "http://api.test",
      fetch: fake.fetch,
    });

    await expect(client.addToCart("v1", 3)).rejects.toThrow(
      expect.toSatisfy((error: unknown) => {
        expect.assert(error instanceof ShopClientError);
        expect(error.status).toBe(409);
        expect(error.code).toBe("out_of_stock");
        expect(error.message).toBe("Only 1 left.");

        return true;
      })
    );
  });

  it("reads a refusal with no envelope as a failure with a plain message", async () => {
    const fake = fakeFetch(() => new Response("bad gateway", { status: 502 }));
    const client = createShopClient({
      apiUrl: "http://api.test",
      fetch: fake.fetch,
    });

    await expect(client.cart()).rejects.toThrow(
      expect.toSatisfy((error: unknown) => {
        expect.assert(error instanceof ShopClientError);
        expect(error.code).toBe("failed");
        expect(error.status).toBe(502);

        return true;
      })
    );
  });

  it("calls a stopped api unreachable", async () => {
    const client = createShopClient({
      apiUrl: "http://api.test",
      fetch: () => Promise.reject(new TypeError("Failed to fetch")),
    });

    await expect(client.zones()).rejects.toThrow(
      expect.toSatisfy((error: unknown) => {
        expect.assert(error instanceof ShopClientError);
        expect(error.code).toBe("unreachable");

        return true;
      })
    );
  });
});
