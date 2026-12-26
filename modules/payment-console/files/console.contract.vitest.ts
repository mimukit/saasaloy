import { afterEach, beforeEach, describe, vi } from "vitest";
import { paymentContract } from "../testing/contract";
import { consolePayment } from "./console";

describe("the console payment provider", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  paymentContract("console", () => consolePayment(), {
    callbackPaths: ["complete", "checkout/forged"],
  });
});
