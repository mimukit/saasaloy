import { describe, expect, it, vi } from "vitest";
import { defineSubscription } from "../define";
import { stripeSubscription } from "./stripe";

// Stripe charges every period on its own schedule. If this provider ever claimed that a
// renewal is paid through `payment`, a subscriber would be charged twice.

vi.mock(import("cloudflare:workers"), () => ({ env: {} }) as never);

describe(stripeSubscription, () => {
  it("never leaves a renewal to the payment capability", () => {
    const { create } = defineSubscription({
      providers: [stripeSubscription()],
    });

    expect(create({ SUBSCRIPTION_PROVIDER: "stripe" }).renewsByPayment).toBe(
      false
    );
  });
});
