// Tests for ./commands.ts against the real ./nav.ts. This file is NOT in the descriptor's
// `scaffolds[].files` list, so `add admin` never copies it into a user's project; it
// exists for this repo only, the same way ../lib/initials.test.ts does. Run it with
// `pnpm test:modules`.
//
// nav.ts and commands.ts import icons from lucide-react, which this repo does not
// install. scripts/ts-resolve-hook.ts answers that import with stub components, so the
// real NAV_AREAS loads here unchanged.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { Command } from "@repo/ui/lib/shell/commands";
import {
  COMMAND_KEYS,
  findConflicts,
  mergeRegistrations,
} from "../../../../command/files/ui/lib/command/registry.ts";
import {
  SIDEBAR_KEYS,
  TABLE_KEYS,
} from "../../../../shell/files/ui/lib/shell/shell-keys.ts";
import { adminCommands, commandSlug, goToId } from "./commands.ts";
import { NAV_AREAS } from "./nav.ts";
import { QUICK_ACTION_ORDER, QUICK_ACTION_SOURCES } from "./quick-actions.ts";
import { SETTINGS, settingsFor } from "./settings.ts";

function build() {
  const calls: string[] = [];
  const commands = adminCommands({
    navigate: (to) => {
      calls.push(`navigate ${to}`);
    },
    signOut: () => {
      calls.push("sign out");
    },
    setTheme: (theme) => {
      calls.push(`theme ${theme}`);
    },
    currentTheme: () => "dark",
  });
  return { commands, calls };
}

const rows = [
  ...NAV_AREAS.flatMap((area) => area.groups.flatMap((group) => group.items)),
  ...SETTINGS,
];

describe("adminCommands", () => {
  it("gives every NAV_AREAS and SETTINGS row a Go to command that opens the row", () => {
    const { commands, calls } = build();
    assert.ok(rows.length > 0);
    for (const row of rows) {
      const command = commands.find(
        (candidate) => candidate.title === `Go to ${row.label}`
      );
      assert.ok(command, `no command for the row "${row.label}"`);
      assert.equal(command.group, "navigation");
      assert.match(command.id, /^admin\.go-to-[a-z0-9-]+$/);
      assert.equal(
        command.shortcut,
        "shortcut" in row ? row.shortcut : undefined
      );
      calls.length = 0;
      command.run({ source: "palette" });
      assert.deepEqual(calls, [`navigate ${row.to}`]);
    }
  });

  it("binds G O to Dashboard and G U to Users", () => {
    const { commands } = build();
    const keyOf = (title: string) =>
      commands.find((command) => command.title === title)?.shortcut;
    assert.equal(keyOf("Go to Dashboard"), "G O");
    assert.equal(keyOf("Go to Users"), "G U");
  });

  it("binds G M to Members, a settings row, and opens /members", () => {
    const { commands, calls } = build();
    const members = commands.find((command) => command.shortcut === "G M");
    assert.ok(members);
    assert.equal(members.title, "Go to Members");
    members.run({ source: "shortcut" });
    assert.deepEqual(calls, ["navigate /members"]);
  });

  it("gives no two commands one shortcut", () => {
    const { commands } = build();
    const shortcuts = commands
      .map((command) => command.shortcut?.toUpperCase())
      .filter((shortcut) => shortcut !== undefined);
    assert.ok(shortcuts.length > 0);
    assert.equal(
      new Set(shortcuts).size,
      shortcuts.length,
      shortcuts.join(", ")
    );
  });

  it("gives no two commands one id", () => {
    const { commands } = build();
    const ids = commands.map((command) => command.id);
    assert.equal(new Set(ids).size, ids.length, ids.join(", "));
  });

  it("adds sign out and the three theme choices", () => {
    const { commands, calls } = build();
    const run = (title: string) => {
      const command = commands.find((candidate) => candidate.title === title);
      assert.ok(command, `no command "${title}"`);
      command.run({ source: "palette" });
      return command;
    };

    assert.equal(run("Sign out").group, "actions");
    for (const label of ["Light", "Dark", "System"]) {
      assert.equal(run(`Theme: ${label}`).group, "preferences");
    }
    assert.deepEqual(calls, [
      "sign out",
      "theme light",
      "theme dark",
      "theme system",
    ]);
  });

  it("marks the theme in use as the active choice", () => {
    const { commands } = build();
    const active = commands
      .filter((command) => command.active?.() === true)
      .map((command) => command.id);
    assert.deepEqual(active, ["admin.theme-dark"]);
  });
});

// The shipped key map with every module installed: this app's commands, the `command`
// module's own two, the sidebar toggle and the four table keys, all read from the same
// constants the components bind. Plan 0084 makes this the gate for the default bindings.
describe("the default key map", () => {
  it("has no conflict between any two default bindings", () => {
    const { commands } = build();
    const keys = (
      group: Command["group"],
      entries: readonly { id: Command["id"]; shortcut: string }[]
    ): Command[] =>
      entries.map(({ id, shortcut }) => ({
        id,
        title: id,
        group,
        shortcut,
        run: () => {
          // The conflict check never runs a command.
        },
      }));

    const resolved = mergeRegistrations([
      {
        id: "command",
        scope: "global",
        commands: keys("actions", Object.values(COMMAND_KEYS)),
      },
      {
        id: "shell",
        scope: "global",
        commands: keys("actions", Object.values(SIDEBAR_KEYS)),
      },
      { id: "app", scope: "global", commands },
      {
        id: "table",
        scope: "data-table",
        commands: keys("page", Object.values(TABLE_KEYS)),
      },
    ]);
    assert.equal(resolved.length, commands.length + 7);
    const conflicts = findConflicts(resolved).map(
      ({ first, second }) =>
        `${first.command.id} (${first.command.shortcut ?? ""}) / ` +
        `${second.command.id} (${second.command.shortcut ?? ""})`
    );
    assert.deepEqual(conflicts, []);
  });
});

describe("the settings rows", () => {
  it("start with Members and end with System", () => {
    assert.equal(SETTINGS[0].to, "/members");
    assert.equal(SETTINGS.at(-1)?.to, "/system");
  });

  it("are not nav rows, and the sidebar has one Settings row", () => {
    const navPaths = NAV_AREAS.flatMap((area) =>
      area.groups.flatMap((group) => group.items.map((item) => item.to))
    );
    for (const row of SETTINGS) {
      assert.ok(!navPaths.includes(row.to), `${row.to} is also a nav row`);
    }
    assert.equal(navPaths.filter((to) => to === "/settings").length, 1);
  });

  it("own their path and the paths under it, and nothing else", () => {
    assert.equal(settingsFor("/members")?.label, "Members");
    assert.equal(settingsFor("/system/queue")?.label, "System");
    assert.equal(settingsFor("/membership"), undefined);
    assert.equal(settingsFor("/settings"), undefined);
    assert.equal(settingsFor("/"), undefined);
  });
});

interface Entry {
  readonly table?: string;
  readonly entry?: {
    readonly to?: string;
    readonly label?: string;
    readonly shortcut?: string;
    readonly quickAction?: true | string;
  };
}

/** Every admin.nav, admin.settings and admin.actions row of every module, gated or not. */
const moduleRows = (() => {
  const modules = join(import.meta.dirname, "../../../..");
  return readdirSync(modules).flatMap((name) => {
    let descriptor: { entries?: readonly Entry[] };
    try {
      descriptor = JSON.parse(
        readFileSync(join(modules, name, "registry-item.json"), "utf-8")
      );
    } catch {
      return [];
    }
    return (descriptor.entries ?? []).flatMap((entry) =>
      ["admin.nav", "admin.settings", "admin.actions"].includes(
        entry.table ?? ""
      ) && entry.entry !== undefined
        ? [{ module: name, table: entry.table ?? "", ...entry.entry }]
        : []
    );
  });
})();

// The shipped list holds no module row, because this repo ships no generated table; the
// rows below come from every module's descriptor, as a project with all of them gets.
describe("every module's admin rows", () => {
  it("add no shortcut that collides with another or with a default binding", () => {
    const { commands } = build();
    const rowCommands = moduleRows.flatMap((row): Command[] =>
      row.shortcut === undefined
        ? []
        : [
            {
              id: `${row.module}.${row.table}-${row.to ?? ""}`,
              title: row.label ?? "",
              group: "navigation",
              shortcut: row.shortcut,
              run: () => {
                // The conflict check never runs a command.
              },
            },
          ]
    );
    assert.ok(rowCommands.some((command) => command.shortcut === "C P"));
    const resolved = mergeRegistrations([
      {
        id: "command",
        scope: "global",
        commands: Object.values(COMMAND_KEYS).map(({ id, shortcut }) => ({
          id,
          title: id,
          group: "actions" as const,
          shortcut,
          run: () => {
            // The conflict check never runs a command.
          },
        })),
      },
      { id: "app", scope: "global", commands },
      { id: "modules", scope: "global", commands: rowCommands },
    ]);
    const conflicts = findConflicts(resolved).map(
      ({ first, second }) =>
        `${first.command.id} (${first.command.shortcut ?? ""}) / ` +
        `${second.command.id} (${second.command.shortcut ?? ""})`
    );
    assert.deepEqual(conflicts, []);
  });

  it("give no two commands one id, across the shipped rows and every module's rows", () => {
    const { commands } = build();
    const ids = [
      ...commands.map((command) => command.id),
      ...moduleRows.map((row) =>
        row.table === "admin.settings"
          ? goToId(row.label ?? "", "settings")
          : row.table === "admin.actions"
            ? `admin.${commandSlug(row.label ?? "")}`
            : goToId(row.label ?? "", "nav")
      ),
    ];
    const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);
    assert.deepEqual(repeated, []);
  });

  it("name every quick action in QUICK_ACTION_ORDER", () => {
    const marked = [...QUICK_ACTION_SOURCES, ...moduleRows].filter(
      (row) => row.quickAction !== undefined
    );
    assert.ok(marked.length > 0);
    for (const row of marked) {
      assert.ok(
        QUICK_ACTION_ORDER.includes(row.to ?? ""),
        `the quick action ${row.to ?? ""} is not in QUICK_ACTION_ORDER`
      );
    }
    assert.ok(QUICK_ACTION_ORDER.includes(COMMAND_KEYS.showShortcuts.id));
  });
});
