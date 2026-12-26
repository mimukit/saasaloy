import { afterEach, beforeEach, describe, vi } from "vitest";
import { smsContract } from "../testing/contract";
import { consoleSms } from "./console";

describe("the console sms provider", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  smsContract("console", () => consoleSms());
});
