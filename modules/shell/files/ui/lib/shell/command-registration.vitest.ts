// Tests for ./command-registration.ts.
//
// The type import from ./commands.ts is erased, so React is never loaded.

import { describe, expect, it } from "vitest";
import { commandsKey, delegateToLatest } from "./command-registration";
import type { Command } from "./commands";

function command(overrides: Partial<Command> = {}): Command {
  return {
    id: "shell.toggle-sidebar",
    title: "Toggle sidebar",
    group: "actions",
    shortcut: "Mod+B",
    run: () => {},
    ...overrides,
  };
}

describe(commandsKey, () => {
  it("ignores new run and when closures", () => {
    const first = commandsKey([command({ when: () => true })]);
    const second = commandsKey([command({ run: () => {}, when: () => false })]);

    expect(first).toBe(second);
  });

  it("changes with each part of a command's shape", () => {
    const base = commandsKey([command()]);
    const changes: Partial<Command>[] = [
      { id: "shell.other" },
      { title: "Hide sidebar" },
      { group: "preferences" },
      { shortcut: "Mod+Shift+B" },
      { shortcut: undefined },
      { keywords: ["nav"] },
      { when: () => true },
      { active: () => true },
      { quickAction: true },
      { quickAction: "Hide the sidebar" },
    ];
    for (const change of changes) {
      expect(
        commandsKey([command(change)]),
        String(Object.keys(change))
      ).not.toBe(base);
    }
  });

  it("changes with the order and the length of the list", () => {
    const a = command({ id: "shell.a" });
    const b = command({ id: "shell.b" });

    expect(commandsKey([a, b])).not.toBe(commandsKey([b, a]));
    expect(commandsKey([a])).not.toBe(commandsKey([a, b]));
  });
});

describe(delegateToLatest, () => {
  it("reads the latest active closure of the same id", () => {
    let current = false;
    let latest: readonly Command[] = [command({ active: () => false })];
    const [registered] = delegateToLatest(latest, () => latest);
    latest = [command({ active: () => current })];

    expect(registered?.active?.()).toBeFalsy();

    current = true;

    expect(registered?.active?.()).toBeTruthy();
  });

  it("runs the latest closure of the same id", () => {
    const calls: string[] = [];
    let latest: readonly Command[] = [
      command({ run: () => calls.push("old") }),
    ];
    const [registered] = delegateToLatest(latest, () => latest);
    latest = [command({ run: () => calls.push("new") })];

    registered?.run({ source: "shortcut" });

    expect(calls).toStrictEqual(["new"]);
  });

  it("passes the context through", () => {
    const sources: string[] = [];
    const latest = [command({ run: (ctx) => sources.push(ctx.source) })];
    const [registered] = delegateToLatest(latest, () => latest);

    registered?.run({ source: "palette" });

    expect(sources).toStrictEqual(["palette"]);
  });

  it("reads the latest when, and keeps when absent when it was absent", () => {
    let open = false;
    const latest = [command({ when: () => open }), command({ id: "shell.b" })];
    const [gated, plain] = delegateToLatest(latest, () => latest);

    expect(gated?.when?.()).toBeFalsy();

    open = true;

    expect(gated?.when?.()).toBeTruthy();
    expect(plain?.when).toBeUndefined();
  });

  it("does nothing, and reports false, once the id has left the list", () => {
    const calls: string[] = [];
    let latest: readonly Command[] = [
      command({ when: () => true, run: () => calls.push("ran") }),
    ];
    const [registered] = delegateToLatest(latest, () => latest);
    latest = [];

    registered?.run({ source: "shortcut" });

    expect(calls).toStrictEqual([]);
    expect(registered?.when?.()).toBeFalsy();
  });

  it("keeps every other field", () => {
    const latest = [command({ keywords: ["nav"] })];
    const [registered] = delegateToLatest(latest, () => latest);

    expect(registered?.id).toBe("shell.toggle-sidebar");
    expect(registered?.title).toBe("Toggle sidebar");
    expect(registered?.group).toBe("actions");
    expect(registered?.shortcut).toBe("Mod+B");
    expect(registered?.keywords).toStrictEqual(["nav"]);
  });
});
