import { describe, expect, it, vi } from "vitest";
import { createPageSession } from "./page-session";

function setUp() {
  const session = createPageSession();
  const seen: unknown[] = [];
  const leave = vi.fn<() => Promise<void>>().mockResolvedValue();
  session.subscribe(() => seen.push(session.get()));
  session.onLeave(leave);
  return { leave, seen, session };
}

describe(createPageSession, () => {
  it("knows nothing until the page reports", () => {
    expect(createPageSession().get()).toBeUndefined();
  });

  it("follows a sign-in and a sign-out", async () => {
    const { leave, seen, session } = setUp();
    await session.report("ana");

    expect(leave).not.toHaveBeenCalled();

    await session.report(null);
    await session.report("ben");

    expect(seen).toStrictEqual(["ana", null, "ben"]);
    expect(leave).toHaveBeenCalledOnce();
  });

  it("runs the sign-out work when the app starts with nobody signed in", async () => {
    const { leave, session } = setUp();
    await session.report(null);

    expect(leave).toHaveBeenCalledOnce();
  });

  it("does nothing for a report that repeats", async () => {
    const { leave, seen, session } = setUp();
    await session.report("ana");
    await session.report("ana");

    expect(seen).toStrictEqual(["ana"]);
    expect(leave).not.toHaveBeenCalled();
  });

  it("runs the sign-out work when another person takes over", async () => {
    const { leave, session } = setUp();
    await session.report("ana");
    await session.report("ben");

    expect(leave).toHaveBeenCalledOnce();
    expect(session.get()).toBe("ben");
  });

  it("shows the person as gone before the sign-out work ends", async () => {
    const { leave, session } = setUp();
    const work = Promise.withResolvers<undefined>();
    leave.mockReturnValue(work.promise);
    await session.report("ana");
    const reported = session.report(null);

    expect(session.get()).toBeNull();

    work.resolve(undefined);
    await reported;
  });

  it("drops the sign-out work and a listener that were taken back", async () => {
    const session = createPageSession();
    const leave = vi.fn<() => Promise<void>>();
    const listener = vi.fn<() => void>();
    session.onLeave(leave)();
    session.subscribe(listener)();
    await session.report("ana");
    await session.report(null);

    expect(leave).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });
});
