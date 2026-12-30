import { afterEach, beforeEach, describe, vi } from "vitest";
import { pushContract } from "../testing/contract";
import { consolePush } from "./console";

describe("the console push provider", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  pushContract("console", () => consolePush());
});
