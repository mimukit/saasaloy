// Tests for ./shop-format.ts.

import { describe, expect, it } from "vitest";
import {
  addressLines,
  addLine,
  amountText,
  applyPrice,
  draftFromVariant,
  draftTotals,
  eventText,
  formatAddress,
  headerActions,
  methodLabel,
  nextAction,
  parseAmount,
  percent,
  phoneReady,
  relativeTime,
  setLineQuantity,
  variantChanges,
  variantProblem,
} from "./shop-format";
import type { NextActionInput } from "./shop-format";

describe("parseAmount and amountText", () => {
  it("reads a typed amount exactly, in minor units", () => {
    expect(parseAmount("1450", "BDT")).toBe(145_000);
    expect(parseAmount(" 1,450.5 ", "BDT")).toBe(145_050);
    expect(parseAmount("0.01", "BDT")).toBe(1);
    expect(parseAmount("990", "JPY")).toBe(990);
  });

  it("refuses an amount it cannot read exactly", () => {
    expect(parseAmount("", "BDT")).toBeNull();
    expect(parseAmount("12.345", "BDT")).toBeNull();
    expect(parseAmount("-5", "BDT")).toBeNull();
    expect(parseAmount("1e3", "BDT")).toBeNull();
    expect(parseAmount("9.5", "JPY")).toBeNull();
  });

  it("writes an amount back as a field holds it", () => {
    expect(amountText(145_000, "BDT")).toBe("1450");
    expect(amountText(145_050, "BDT")).toBe("1450.50");
    expect(amountText(990, "JPY")).toBe("990");
  });
});

describe("addressLines and formatAddress", () => {
  const address = {
    area: "Dhanmondi",
    city: "Dhaka",
    country: "BD",
    line1: "House 12, Road 7",
    line2: null,
    name: "Nusrat Jahan",
    phone: "+8801712345678",
    postalCode: "1209",
  };

  it("keeps a space or a comma between every part", () => {
    expect(addressLines(address)).toStrictEqual([
      "House 12, Road 7, Dhanmondi",
      "Dhaka 1209",
    ]);
    expect(formatAddress(address)).toBe(
      "House 12, Road 7, Dhanmondi, Dhaka 1209"
    );
  });

  it("drops the parts that are empty", () => {
    expect(
      addressLines({ ...address, area: " ", postalCode: null })
    ).toStrictEqual(["House 12, Road 7", "Dhaka"]);
  });

  it("names a country outside the home one", () => {
    expect(addressLines({ ...address, country: "IN" }, "BD")).toStrictEqual([
      "House 12, Road 7, Dhanmondi",
      "Dhaka 1209",
      "IN",
    ]);
  });

  it("reads a stored address that is not an object as no lines", () => {
    expect(addressLines(null)).toStrictEqual([]);
    expect(formatAddress("x")).toBe("");
  });
});

describe(methodLabel, () => {
  it("names cash on delivery and words a provider's id", () => {
    expect(methodLabel("cod")).toBe("Cash on delivery");
    expect(methodLabel("bkash")).toBe("Bkash");
    expect(methodLabel("bank_transfer")).toBe("Bank transfer");
    expect(methodLabel(null)).toBe("No method");
  });
});

describe(relativeTime, () => {
  const now = new Date("2026-11-17T10:00:00.000Z");

  it("words the distance with spaces between number and unit", () => {
    expect(relativeTime("2026-11-17T09:48:00.000Z", now, "en")).toBe(
      "12 min. ago"
    );
    expect(relativeTime("2026-11-16T10:00:00.000Z", now, "en")).toBe(
      "yesterday"
    );
  });
});

describe(percent, () => {
  it("rounds a rate to a whole percent", () => {
    expect(percent(0.8213, "en")).toBe("82%");
    expect(percent(0, "en")).toBe("0%");
  });
});

describe(eventText, () => {
  it("names the staff member who moved the order", () => {
    expect(
      eventText(
        {
          actorName: "Rafi Ahmed",
          actorType: "staff",
          fromStatus: "placed",
          toStatus: "confirmed",
        },
        "Nusrat Jahan"
      )
    ).toBe("Confirmed by Rafi Ahmed");
  });

  it("names the buyer on a checkout and the system on its own moves", () => {
    expect(
      eventText(
        {
          actorName: null,
          actorType: "system",
          fromStatus: null,
          toStatus: "placed",
        },
        "Nusrat Jahan"
      )
    ).toBe("Placed by Nusrat Jahan");
    expect(
      eventText(
        {
          actorName: null,
          actorType: "system",
          fromStatus: "placed",
          toStatus: "confirmed",
        },
        "Nusrat Jahan"
      )
    ).toBe("Confirmed automatically");
  });

  it("names a removed staff account plainly", () => {
    expect(
      eventText(
        {
          actorName: null,
          actorType: "staff",
          fromStatus: "confirmed",
          toStatus: "shipped",
        },
        "Nusrat Jahan"
      )
    ).toBe("Shipped by a staff member");
  });
});

describe("the variant grid", () => {
  const variant = {
    active: true,
    id: "v1",
    prices: [
      { amount: 145_000, currency: "BDT" },
      { amount: 1500, currency: "USD" },
    ],
    sku: "PNJ-IND-M",
    stock: { onHand: 10 },
  };

  it("starts a draft from the stored variant in the store currency", () => {
    expect(draftFromVariant(variant, "BDT")).toStrictEqual({
      active: true,
      id: "v1",
      price: "1450",
      sku: "PNJ-IND-M",
      stock: "10",
    });
  });

  it("finds which half of a row changed", () => {
    const saved = draftFromVariant(variant, "BDT");

    expect(variantChanges(saved, saved)).toStrictEqual({
      stock: false,
      variant: false,
    });
    expect(variantChanges(saved, { ...saved, stock: "12" })).toStrictEqual({
      stock: true,
      variant: false,
    });
    expect(variantChanges(saved, { ...saved, price: "1450.00" })).toStrictEqual(
      {
        stock: false,
        variant: false,
      }
    );
    expect(variantChanges(saved, { ...saved, price: "1500" })).toStrictEqual({
      stock: false,
      variant: true,
    });
  });

  it("says what stops a row from saving", () => {
    const saved = draftFromVariant(variant, "BDT");

    expect(variantProblem(saved, "BDT")).toBeNull();
    expect(variantProblem({ ...saved, price: "" }, "BDT")).toBe(
      "Add a price to activate"
    );
    expect(
      variantProblem({ ...saved, active: false, price: "" }, "BDT")
    ).toBeNull();
    expect(variantProblem({ ...saved, price: "14.505" }, "BDT")).toBe(
      "Use an amount such as 1450 or 1450.50"
    );
    expect(variantProblem({ ...saved, stock: "-1" }, "BDT")).toBe(
      "Stock is a whole number, 0 or more"
    );
  });

  it("sets one price on every row", () => {
    const rows = [
      draftFromVariant(variant, "BDT"),
      { ...draftFromVariant(variant, "BDT"), id: "v2", price: "" },
    ];

    expect(applyPrice(rows, "1500").map((row) => row.price)).toStrictEqual([
      "1500",
      "1500",
    ]);
  });
});

describe(nextAction, () => {
  const base: NextActionInput = {
    paymentMethod: "cod",
    payments: [
      { reviewable: true, status: "pending", takesNoSubmission: true },
    ],
    refundDue: false,
    restocked: false,
    status: "placed",
  };

  it("asks for a call on a placed COD order", () => {
    const next = nextAction(base);

    expect(next.primary?.action).toBe("confirm");
    expect(next.secondary.map((step) => step.action)).toStrictEqual(["cancel"]);
  });

  it("waits on an unpaid online order, and offers the review once it is submitted", () => {
    const waiting = nextAction({
      ...base,
      paymentMethod: "bkash",
      payments: [
        { reviewable: false, status: "pending", takesNoSubmission: false },
      ],
    });

    expect(waiting.primary).toBeNull();

    const submitted = nextAction({
      ...base,
      paymentMethod: "bkash",
      payments: [
        { reviewable: true, status: "submitted", takesNoSubmission: false },
      ],
    });

    expect(submitted.primary?.action).toBe("confirmPayment");
  });

  it("ships a confirmed order and delivers a shipped one", () => {
    expect(nextAction({ ...base, status: "confirmed" }).primary?.action).toBe(
      "ship"
    );

    const shipped = nextAction({ ...base, status: "shipped" });

    expect(shipped.primary?.action).toBe("deliver");
    expect(shipped.secondary.map((step) => step.action)).toStrictEqual([
      "return",
    ]);
  });

  it("asks for the cash on a delivered COD order until it is confirmed", () => {
    expect(nextAction({ ...base, status: "delivered" }).primary?.action).toBe(
      "confirmPayment"
    );

    const done = nextAction({
      ...base,
      payments: [
        { reviewable: false, status: "successful", takesNoSubmission: true },
      ],
      status: "delivered",
    });

    expect(done.primary).toBeNull();
    expect(done.tone).toBe("ok");
  });

  it("puts a due refund first on a closed order", () => {
    const next = nextAction({ ...base, refundDue: true, status: "cancelled" });

    expect(next.primary?.action).toBe("recordRefund");
    expect(next.tone).toBe("warn");
  });

  it("offers a restock once on a returned order", () => {
    expect(nextAction({ ...base, status: "returned" }).primary?.action).toBe(
      "restock"
    );
    expect(
      nextAction({ ...base, restocked: true, status: "returned" }).primary
    ).toBeNull();
  });
});

describe("the New order lines", () => {
  const shirt = {
    available: 2,
    sku: "PNJ-IND-M",
    title: "Cotton panjabi, Indigo / M",
    unitPrice: 145_000,
    variantId: "v1",
  };

  it("adds a variant once, then counts it up to the stock available", () => {
    let lines = addLine([], shirt);

    expect(lines[0]?.quantity).toBe(1);

    lines = addLine(lines, shirt);
    lines = addLine(lines, shirt);

    expect(lines).toHaveLength(1);
    expect(lines[0]?.quantity).toBe(2);
  });

  it("does not add a sold-out variant", () => {
    expect(addLine([], { ...shirt, available: 0 })).toStrictEqual([]);
  });

  it("caps a typed quantity and removes a line at zero", () => {
    const lines = addLine([], shirt);

    expect(setLineQuantity(lines, "v1", 9)[0]?.quantity).toBe(2);
    expect(setLineQuantity(lines, "v1", 0)).toStrictEqual([]);
  });

  it("adds the shipping to the subtotal", () => {
    const lines = setLineQuantity(addLine([], shirt), "v1", 2);

    expect(draftTotals(lines, 6000)).toStrictEqual({
      shipping: 6000,
      subtotal: 290_000,
      total: 296_000,
    });
  });
});

describe(phoneReady, () => {
  it("waits for a full number", () => {
    expect(phoneReady("0171")).toBeFalsy();
    expect(phoneReady("01712345678")).toBeTruthy();
    expect(phoneReady("+880 1712-345678")).toBeTruthy();
    expect(phoneReady("call me")).toBeFalsy();
  });
});

describe(headerActions, () => {
  const base: NextActionInput = {
    paymentMethod: "cod",
    payments: [
      { reviewable: true, status: "pending", takesNoSubmission: true },
    ],
    refundDue: false,
    restocked: false,
    status: "placed",
  };
  const ids = (steps: readonly { action: string }[]) =>
    steps.map((step) => step.action);

  it("puts the next status move first and Cancel in the overflow menu", () => {
    const actions = headerActions(nextAction(base));

    expect(actions.primary?.action).toBe("confirm");
    expect(ids(actions.secondary)).toStrictEqual([]);
    expect(ids(actions.overflow)).toStrictEqual(["cancel"]);
  });

  it("shows Mark delivered and Mark returned on a shipped order", () => {
    const actions = headerActions(nextAction({ ...base, status: "shipped" }));

    expect(actions.primary?.action).toBe("deliver");
    expect(ids(actions.secondary)).toStrictEqual(["return"]);
    expect(ids(actions.overflow)).toStrictEqual([]);
  });

  it("keeps the payment decisions out of the header", () => {
    const delivered = headerActions(
      nextAction({ ...base, status: "delivered" })
    );

    expect(delivered.primary).toBeNull();

    const refund = headerActions(
      nextAction({ ...base, refundDue: true, status: "returned" })
    );

    expect(refund.primary?.action).toBe("restock");

    const waiting = headerActions(
      nextAction({
        ...base,
        paymentMethod: "bkash",
        payments: [
          { reviewable: true, status: "submitted", takesNoSubmission: false },
        ],
      })
    );

    expect(waiting.primary).toBeNull();
    expect(ids(waiting.overflow)).toStrictEqual(["cancel"]);
  });
});
