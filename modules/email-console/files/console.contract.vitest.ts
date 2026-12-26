import { afterEach, beforeEach, describe, vi } from "vitest";
import { emailContract } from "../testing/contract";
import { consoleEmail } from "./console";

describe("the console email provider", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  emailContract("console", () => consoleEmail());
});
