// Tests for the payment listener's dispatch.

import { afterEach, describe, expect, it } from "vitest";
import {
  orderPaymentListener,
  setOrderPaymentHandler,
} from "./payment-listener";
import type { OrderPaymentChange } from "./payment-listener";

function change(referenceType: string): OrderPaymentChange {
  return {
    from: "pending",
    payment: {
      amount: 100,
      currency: "BDT",
      id: "pay-1",
      method: "card",
      providerData: null,
      referenceId: "order-1",
      referenceType,
      status: "successful",
      userId: null,
    },
    to: "successful",
  };
}

describe(orderPaymentListener, () => {
  afterEach(() => {
    setOrderPaymentHandler(undefined);
  });

  it("hands an order's payment to the registered handler", async () => {
    const seen: string[] = [];
    setOrderPaymentHandler(async (_env, next) => {
      seen.push(next.payment.referenceId);
    });
    await orderPaymentListener()({}, change("order"));

    expect(seen).toStrictEqual(["order-1"]);
  });

  it("ignores a payment for anything but an order", async () => {
    let called = false;
    setOrderPaymentHandler(async () => {
      called = true;
    });
    await orderPaymentListener()({}, change("subscription"));

    expect(called).toBeFalsy();
  });

  it("throws for an order payment while no handler is registered", async () => {
    await expect(orderPaymentListener()({}, change("order"))).rejects.toThrow(
      /handler/
    );
  });
});
