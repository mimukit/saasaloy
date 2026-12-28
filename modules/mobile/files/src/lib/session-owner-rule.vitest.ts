import { describe, expect, it } from "vitest";
import { pickSessionOwner } from "./session-owner-rule";
import type { SessionOwner } from "./session-owner-rule";

const owner = (id: string): SessionOwner => ({
  Provider: () => null,
  id,
  openLink: () => null,
  screen: "web",
});

describe(pickSessionOwner, () => {
  it("leaves the session with the app when no row takes it", () => {
    expect(pickSessionOwner([])).toBeNull();
    expect(pickSessionOwner([null])).toBeNull();
  });

  it("picks the row that takes it", () => {
    const web = owner("web");

    expect(pickSessionOwner([null, web])).toBe(web);
  });

  it("refuses two owners", () => {
    expect(() => pickSessionOwner([owner("a"), owner("b")])).toThrow(
      "These do: a, b."
    );
  });
});
