import {
  addCartItem,
  getCartView,
  getOrCreateUserCart,
} from "@repo/db/repositories/ecommerce/cart";
import { createOrder } from "@repo/db/repositories/ecommerce/orders";
import { customerAddresses } from "@repo/db/schema/ecommerce";
import { payments } from "@repo/db/schema/payment";
import { seedId } from "@repo/db/seed/id";
import { testDatabase } from "@repo/db/testing";
import { describe, expect, it } from "vitest";
import {
  BUYER,
  STORE_CURRENCY,
  makeVariant,
  makeZone,
  orderInput,
} from "../lib/ecommerce/fixtures";
import {
  answer,
  call,
  clientByEmail,
  clientByPhone,
  shopPayments,
} from "./ecommerce-fixtures";

// A buyer's rows stay the buyer's, against the real test database: another signed-in
// buyer cannot list, read, pay for or submit proof on an order, see a saved address, or
// reach a cart by putting its id in the guest cart cookie. Each test makes its rows for
// the seeded `member@example.test` (`BUYER`) and calls as the seeded phone account, a
// different user.
//
// In the saasaloy repo this file is named `.vitest.ts`, so `pnpm test:modules`, which runs
// `node --test` over `*.test.ts`, does not collect it. The descriptor renames it.

const database = testDatabase();

async function statusOf(
  pending: Promise<Response> | Response
): Promise<number> {
  const res = await pending;
  return res.status;
}
shopPayments();

async function buyerOrder() {
  const { variantId } = await makeVariant(database.db, { onHand: 3 });
  const zoneId = await makeZone(database.db);
  return createOrder(
    database.db,
    orderInput(zoneId, [{ quantity: 1, variantId }], { paymentMethod: "bkash" })
  );
}

async function paymentCount(): Promise<number> {
  const rows = await database.db.select({ id: payments.id }).from(payments);
  return rows.length;
}

describe("another buyer's order", () => {
  it("is left out of the caller's order list", async () => {
    const order = await buyerOrder();
    const cookie = await clientByPhone(database);
    const { body, status } = await answer(
      await call(database, "/shop/orders", { cookie })
    );

    expect(status).toBe(200);

    const numbers = (body as { orders: { number: number }[] }).orders.map(
      (row) => row.number
    );

    expect(numbers).not.toContain(order.number);

    const own = await answer(
      await call(database, "/shop/orders", {
        cookie: await clientByEmail(database, "member@example.test"),
      })
    );

    expect(
      (own.body as { orders: { number: number }[] }).orders.map(
        (row) => row.number
      )
    ).toContain(order.number);
  });

  it("answers 404 to a pay-again and a proof submit, and starts no payment", async () => {
    const order = await buyerOrder();
    const cookie = await clientByPhone(database);
    const before = await paymentCount();
    const pay = await call(database, `/shop/orders/${order.number}/pay`, {
      body: { paymentMethod: "cod" },
      cookie,
    });

    expect(pay.status).toBe(404);

    const submit = await call(
      database,
      `/shop/orders/${order.number}/payments/${crypto.randomUUID()}/submit`,
      { body: { transactionId: "TX123", sender: "01700000000" }, cookie }
    );

    expect(submit.status).toBe(404);
    await expect(paymentCount()).resolves.toBe(before);
  });

  it("refuses the order list with no session", async () => {
    await expect(statusOf(call(database, "/shop/orders"))).resolves.toBe(401);
  });
});

describe("another buyer's saved address", () => {
  it("is left out of the caller's list", async () => {
    await database.db.insert(customerAddresses).values({
      city: "Dhaka",
      id: crypto.randomUUID(),
      line1: "Buyer's own house",
      name: "Grace Member",
      phone: "+8801712345678",
      userId: BUYER,
    });
    const cookie = await clientByPhone(database);
    const res = await call(database, "/shop/addresses", { cookie });
    const text = await res.text();

    expect({ body: text, status: res.status }).toMatchObject({ status: 200 });
    expect(text).not.toContain("Buyer's own house");
    await expect(statusOf(call(database, "/shop/addresses"))).resolves.toBe(
      401
    );
  });
});

describe("another buyer's cart", () => {
  it("is not reachable through the guest cart cookie, signed out or in", async () => {
    const { variantId } = await makeVariant(database.db, { onHand: 5 });
    const cart = await getOrCreateUserCart(database.db, BUYER, STORE_CURRENCY);
    await addCartItem(database.db, cart.id, variantId, 2);

    const signedOut = await answer(
      await call(database, "/shop/cart", {
        cookie: `shop_cart=${cart.id}`,
      })
    );

    expect(signedOut.status).toBe(200);
    expect((signedOut.body as { lines: unknown[] }).lines).toStrictEqual([]);

    const phone = await clientByPhone(database);
    const signedIn = await answer(
      await call(database, "/shop/cart", {
        cookie: `${phone}; shop_cart=${cart.id}`,
      })
    );

    expect(signedIn.status).toBe(200);
    expect(signedIn.body).toMatchObject({
      lines: [],
      userId: seedId("users", "phone-member"),
    });

    const after = await getCartView(database.db, cart.id);

    expect(after.lines.map((line) => line.quantity)).toStrictEqual([2]);
  });
});
