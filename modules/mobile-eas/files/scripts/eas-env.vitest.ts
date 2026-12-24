import { describe, expect, it } from "vitest";
import {
  blankKeys,
  commandLine,
  envCreateCommands,
  parseSyncArgs,
  publicValues,
  syncEnvironments,
} from "./eas-env";
import type { Command } from "./eas-env";

const VALUES = new Map([
  ["BETTER_AUTH_SECRET", "s3cret-never-in-a-bundle"],
  ["EXPO_PUBLIC_API_URL", "https://api.example.com"],
  ["DATABASE_URL", "postgres://user:pw@db/app"],
  ["PUBLIC_API_URL", "https://api.example.com"],
]);

function fakeDeps(values: Record<"dev" | "prod", Map<string, string>>) {
  const ran: Command[] = [];
  const lines: string[] = [];
  return {
    ran,
    lines,
    deps: {
      load: async (environment: "dev" | "prod") =>
        await Promise.resolve(values[environment]),
      run: async (command: Command) => {
        ran.push(command);
        return await Promise.resolve(0);
      },
      log: (line: string) => {
        lines.push(line);
      },
    },
  };
}

describe(publicValues, () => {
  it("keeps only EXPO_PUBLIC_ keys", () => {
    expect([...publicValues(VALUES).keys()]).toStrictEqual([
      "EXPO_PUBLIC_API_URL",
    ]);
  });
});

describe(blankKeys, () => {
  it("names each key with no value", () => {
    expect(
      blankKeys(
        new Map([
          ["EXPO_PUBLIC_A", ""],
          ["EXPO_PUBLIC_B", "x"],
          ["EXPO_PUBLIC_C", "  "],
        ])
      )
    ).toStrictEqual(["EXPO_PUBLIC_A", "EXPO_PUBLIC_C"]);
  });
});

describe(envCreateCommands, () => {
  it("writes one forced plaintext eas env:create per public key", () => {
    expect(envCreateCommands("production", VALUES)).toStrictEqual([
      {
        command: "pnpm",
        args: [
          "exec",
          "eas",
          "env:create",
          "--environment",
          "production",
          "--name",
          "EXPO_PUBLIC_API_URL",
          "--value",
          "https://api.example.com",
          "--type",
          "string",
          "--visibility",
          "plaintext",
          "--scope",
          "project",
          "--force",
          "--non-interactive",
        ],
      },
    ]);
  });

  it("never puts a server key or its value in a command", () => {
    const text = JSON.stringify(envCreateCommands("preview", VALUES));

    expect(text).not.toContain("BETTER_AUTH_SECRET");
    expect(text).not.toContain("s3cret-never-in-a-bundle");
    expect(text).not.toContain("DATABASE_URL");
    expect(text).not.toContain('"PUBLIC_API_URL"');
  });
});

describe(commandLine, () => {
  it("quotes a part with a space or a quote", () => {
    expect(
      commandLine({ command: "pnpm", args: ["--value", "it's here"] })
    ).toBe("pnpm --value 'it'\\''s here'");
  });
});

describe(parseSyncArgs, () => {
  it("syncs every environment by default", () => {
    expect(parseSyncArgs([])).toStrictEqual({
      environments: ["development", "preview", "production"],
      dryRun: false,
    });
  });

  it("reads repeated --environment and --dry-run", () => {
    expect(
      parseSyncArgs([
        "--environment",
        "preview",
        "--dry-run",
        "--environment",
        "production",
        "--environment",
        "preview",
      ])
    ).toStrictEqual({ environments: ["preview", "production"], dryRun: true });
  });

  it("throws on an unknown environment or option", () => {
    expect(() => parseSyncArgs(["--environment", "staging"])).toThrow(
      /--environment takes development, preview, production/u
    );
    expect(() => parseSyncArgs(["--environment"])).toThrow(/Got ""/u);
    expect(() => parseSyncArgs(["--force"])).toThrow(/Unknown option --force/u);
  });
});

describe(syncEnvironments, () => {
  it("reads dev values for development and prod values for the other two", async () => {
    const { deps, ran } = fakeDeps({
      dev: new Map([["EXPO_PUBLIC_API_URL", "http://100.64.0.1:4000"]]),
      prod: VALUES,
    });
    await syncEnvironments(
      { environments: ["development", "preview", "production"], dryRun: false },
      deps
    );

    expect(
      ran.map((command) => [command.args[4], command.args[8]])
    ).toStrictEqual([
      ["development", "http://100.64.0.1:4000"],
      ["preview", "https://api.example.com"],
      ["production", "https://api.example.com"],
    ]);
  });

  it("runs nothing and never passes a server key in a dry run", async () => {
    const { deps, ran, lines } = fakeDeps({ dev: VALUES, prod: VALUES });
    const planned = await syncEnvironments(
      { environments: ["development", "preview", "production"], dryRun: true },
      deps
    );

    expect(ran).toStrictEqual([]);
    expect(planned).toHaveLength(3);
    expect(
      lines.filter((line) => !line.startsWith("would run: pnpm exec eas"))
    ).toStrictEqual([]);
    expect(lines.join("\n")).not.toContain("BETTER_AUTH_SECRET");
  });

  it("stops before any call when a public key is blank", async () => {
    const { deps, ran } = fakeDeps({
      dev: new Map([["EXPO_PUBLIC_API_URL", "http://localhost:4000"]]),
      prod: new Map([["EXPO_PUBLIC_API_URL", ""]]),
    });

    await expect(
      syncEnvironments(
        { environments: ["development", "production"], dryRun: false },
        deps
      )
    ).rejects.toThrow(
      /production \(prod values\) has no value for EXPO_PUBLIC_API_URL/u
    );
    expect(ran).toStrictEqual([]);
  });

  it("throws when a call fails", async () => {
    const { deps } = fakeDeps({ dev: VALUES, prod: VALUES });

    await expect(
      syncEnvironments(
        { environments: ["production"], dryRun: false },
        { ...deps, run: async () => await Promise.resolve(1) }
      )
    ).rejects.toThrow(/exited with 1/u);
  });
});
