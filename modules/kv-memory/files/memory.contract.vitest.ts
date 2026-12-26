import { afterEach, beforeEach, describe, vi } from "vitest";
import { kvContract } from "../testing/contract";
import { memory } from "./memory";

describe("the memory kv provider", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  kvContract("memory", () => memory(), {
    advance: (seconds) => {
      vi.setSystemTime(Date.now() + seconds * 1000);
    },
  });
});
