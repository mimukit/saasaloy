// Tests for the order status machine.
//
// The table is plan 0106's grill Q2 table, written out again here on purpose: a change to
// `ORDER_TRANSITIONS` must also change this list, or the test goes red.

import { describe, expect, it } from "vitest";
import { EcommerceError } from "./errors";
import {
  assertTransition,
  canTransition,
  isOrderStatus,
  isTerminalStatus,
  nextStatuses,
  ORDER_STATUSES,
} from "./status";
import type { OrderStatus } from "./status";

const ALLOWED: readonly (readonly [OrderStatus, OrderStatus])[] = [
  ["placed", "confirmed"],
  ["placed", "cancelled"],
  ["confirmed", "shipped"],
  ["confirmed", "cancelled"],
  ["shipped", "delivered"],
  ["shipped", "returned"],
];

const allowed = new Set(ALLOWED.map(([from, to]) => `${from}->${to}`));

describe("order statuses", () => {
  it("are the six the plan names", () => {
    expect([...ORDER_STATUSES].toSorted()).toStrictEqual([
      "cancelled",
      "confirmed",
      "delivered",
      "placed",
      "returned",
      "shipped",
    ]);
  });

  it("recognises a status and refuses other text", () => {
    expect(isOrderStatus("placed")).toBeTruthy();
    expect(isOrderStatus("paid")).toBeFalsy();
    expect(isOrderStatus(null)).toBeFalsy();
  });
});

describe(canTransition, () => {
  it("allows every transition in the table", () => {
    for (const [from, to] of ALLOWED) {
      expect(canTransition(from, to), `${from}->${to}`).toBeTruthy();
    }
  });

  it("refuses every transition outside the table, self moves included", () => {
    let refused = 0;
    for (const from of ORDER_STATUSES) {
      for (const to of ORDER_STATUSES) {
        if (allowed.has(`${from}->${to}`)) {
          continue;
        }

        expect(canTransition(from, to), `${from}->${to}`).toBeFalsy();

        refused += 1;
      }
    }

    expect(refused).toBe(36 - ALLOWED.length);
  });

  it("refuses an unknown status on either side", () => {
    expect(canTransition("placed", "paid")).toBeFalsy();
    expect(canTransition("paid", "confirmed")).toBeFalsy();
  });
});

describe(assertTransition, () => {
  it("passes an allowed transition", () => {
    expect(() => assertTransition("confirmed", "shipped")).not.toThrow();
  });

  it("throws invalid_transition for every refused one", () => {
    for (const from of ORDER_STATUSES) {
      for (const to of ORDER_STATUSES) {
        if (allowed.has(`${from}->${to}`)) {
          continue;
        }

        expect(() => assertTransition(from, to), `${from}->${to}`).toThrow(
          expect.toSatisfy(
            (error: unknown) =>
              error instanceof EcommerceError &&
              error.code === "invalid_transition"
          )
        );
      }
    }
  });
});

describe(nextStatuses, () => {
  it("lists the moves out of each status", () => {
    expect(nextStatuses("placed")).toStrictEqual(["confirmed", "cancelled"]);
    expect(nextStatuses("confirmed")).toStrictEqual(["shipped", "cancelled"]);
    expect(nextStatuses("shipped")).toStrictEqual(["delivered", "returned"]);
    expect(nextStatuses("delivered")).toStrictEqual([]);
  });

  it("marks delivered, cancelled and returned as terminal", () => {
    expect(
      ORDER_STATUSES.filter((status) => isTerminalStatus(status)).toSorted()
    ).toStrictEqual(["cancelled", "delivered", "returned"]);
  });
});
