import { describe, expect, it, vi } from "vitest";
import { createLinkStore } from "./links";

const link = { notificationId: "n1", path: "/orders/42", userId: "ana" };

describe(createLinkStore, () => {
  it("gives the link once, to the person it is for", () => {
    const links = createLinkStore();
    links.put(link);

    expect(links.waits()).toBe(true);
    expect(links.take("ana")).toBe(link);
    expect(links.waits()).toBe(false);
    expect(links.take("ana")).toBeNull();
  });

  it.each([["ben"], [null], [undefined]])(
    "gives nothing to %s, and drops the link",
    (userId) => {
      const links = createLinkStore();
      links.put(link);

      expect(links.take(userId)).toBeNull();
      expect(links.take("ana")).toBeNull();
    }
  );

  it("keeps the last link, and says that one waits", () => {
    const links = createLinkStore();
    const heard = vi.fn<() => void>();
    const stop = links.subscribe(heard);
    links.put(link);
    links.put({ ...link, path: "/orders/43" });

    expect(heard).toHaveBeenCalledTimes(2);
    expect(links.take("ana")?.path).toBe("/orders/43");

    stop();
    links.put(link);

    expect(heard).toHaveBeenCalledTimes(2);
  });
});
