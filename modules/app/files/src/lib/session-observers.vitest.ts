import { describe, expect, it, vi } from "vitest";
import { observeSession } from "./session-observers";
import type { SessionObserver } from "./session-observers";

describe(observeSession, () => {
  it("tells every observer, past one that throws", async () => {
    const seen = vi.fn<SessionObserver>();
    await observeSession("ana", [
      () => {
        throw new Error("no");
      },
      seen,
    ]);

    expect(seen).toHaveBeenCalledExactlyOnceWith("ana");
  });

  it("passes on that nobody is signed in", async () => {
    const seen = vi.fn<SessionObserver>();
    await observeSession(null, [seen]);

    expect(seen).toHaveBeenCalledExactlyOnceWith(null);
  });
});
