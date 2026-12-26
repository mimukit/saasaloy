import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { validateRegistryItem } from "./schema.js";
import { satisfies } from "./semver.js";

// The `api-keys` split (#229, ADR 0055), read off disk. The core holds what every owner
// shares, and each owner holds what differs. An installed project moves from the old
// single module to the pair by `add api-keys-organization`, which only works while the
// moved files keep their targets and the `auth.ts` rows stay in the core. So the
// split itself is under test here, not just the descriptors' validity.

const MODULES = new URL("../../../../modules/", import.meta.url);

async function readDescriptor(name: string): Promise<Record<string, unknown>> {
  return JSON.parse(
    await readFile(
      fileURLToPath(new URL(`${name}/registry-item.json`, MODULES)),
      "utf-8"
    )
  ) as Record<string, unknown>;
}

interface FileEntry {
  path: string;
  target: string;
  untested?: string;
}
/** The entries a project gets with testing off, without the guards' `untested` notes. */
function payload(files: FileEntry[]): FileEntry[] {
  return files
    .filter((file) => !file.target.endsWith(".test.ts"))
    .map(({ untested: _untested, ...file }) => file);
}

interface RowEntry {
  table: string;
  call?: string;
  import?: { name: string; from: string };
}

describe("the api-keys core", () => {
  it("is valid, depends on auth alone, and asks for one owner", async () => {
    const descriptor = await readDescriptor("api-keys");

    await expect(validateRegistryItem(descriptor)).resolves.toMatchObject({
      valid: true,
    });
    expect(descriptor.dependsOn).toStrictEqual(["auth"]);
    expect(descriptor.requiresOneOf).toStrictEqual([
      "api-keys-organization",
      "api-keys-user",
    ]);
  });

  it("declares a CLI range the CLI in this checkout satisfies", async () => {
    const descriptor = await readDescriptor("api-keys");
    const cli = JSON.parse(
      await readFile(
        fileURLToPath(new URL("../../package.json", import.meta.url)),
        "utf-8"
      )
    ) as { version: string };
    const range = (descriptor.requires as { saasaloy?: string } | undefined)
      ?.saasaloy;

    // An older CLI must refuse this descriptor before `update` plans a delete. The range
    // is raised to the first released CLI that refuses an unmet `requiresOneOf`.
    expect(range).toBeDefined();
    expect(satisfies(cli.version, range ?? "")).toBeTruthy();
  });

  it("registers its config section and keeps the auth.ts and client.ts rows, importing from the owner's fixed path", async () => {
    const descriptor = await readDescriptor("api-keys");
    const patches = descriptor.patches as { file: string; kind: string }[];
    const rows = descriptor.entries as RowEntry[];

    expect(patches.map((patch) => [patch.file, patch.kind])).toStrictEqual([
      ["packages/auth/package.json", "package-json-dependency"],
    ]);
    expect(rows.map((row) => [row.table, row.import?.from])).toStrictEqual([
      ["config.sections", "./sections/api-keys"],
      ["auth.plugins", "./plugins/api-key"],
      ["adminAuth.plugins", "./plugins/api-key"],
      ["auth.plugins", "./plugins/api-key"],
      ["adminAuth.plugins", "./plugins/api-key"],
      ["client.plugins", "./plugins/api-key-client"],
      ["adminClient.plugins", "./plugins/api-key-client"],
    ]);
  });

  it("ships shared files without an owner-specific plugin", async () => {
    const files = (await readDescriptor("api-keys")).files as FileEntry[];

    expect(payload(files).map((file) => file.target)).toStrictEqual([
      "@auth/api-key-owner.ts",
      "@config/sections/api-keys.ts",
      "@auth/plugins/api-key-options.ts",
      "@auth/plugins/api-key-client.ts",
    ]);
  });
});

describe("the api-keys-organization owner", () => {
  it("is valid, stacks on the core and multitenant, and refuses the user owner", async () => {
    const descriptor = await readDescriptor("api-keys-organization");

    await expect(validateRegistryItem(descriptor)).resolves.toMatchObject({
      valid: true,
    });
    expect(descriptor.dependsOn).toStrictEqual(["api-keys", "multitenant"]);
    expect(descriptor.conflictsWith).toStrictEqual(["api-keys-user"]);
    // One skill in the core covers both modes (plan 0083, Q12).
    expect(descriptor.agent).toBeUndefined();
  });

  it("keeps the original file targets and ships the creator check", async () => {
    const files = (await readDescriptor("api-keys-organization"))
      .files as FileEntry[];

    // The targets an installed `api-keys` project already holds. `add` adopts a file
    // only at the path the manifest records it under.
    expect(payload(files)).toStrictEqual([
      {
        path: "files/auth/api-key-creator.ts",
        target: "@auth/api-key-creator.ts",
      },
      {
        path: "files/db/schema/api-keys.ts",
        target: "@db/schema/api-keys.ts",
      },
      {
        path: "files/auth/plugins/api-key.ts",
        target: "@auth/plugins/api-key.ts",
      },
      {
        path: "files/auth/resolvers/api-key.ts",
        target: "@auth/resolvers/api-key.ts",
      },
      {
        path: "files/admin/routes/api-keys.tsx",
        target: "@admin/routes/api-keys.tsx",
      },
      {
        path: "files/admin/components/api-key-workspace.tsx",
        target: "@admin/components/api-key-workspace.tsx",
      },
      {
        path: "files/db/seed/api-keys.ts",
        target: "@db/seed/slices/api-keys.ts",
      },
      {
        path: "files/db/column-classes/api-keys.ts",
        target: "@db/column-classes/api-keys.ts",
      },
    ]);
  });

  it("owns the tenant resolver and the settings row", async () => {
    const rows = (await readDescriptor("api-keys-organization"))
      .entries as RowEntry[];

    expect(rows.map((row) => row.table)).toStrictEqual([
      "multitenant.resolvers",
      "admin.settings",
    ]);
  });

  it("warns that the deployed table survives removal", async () => {
    const warnings = (await readDescriptor("api-keys-organization"))
      .removeWarnings as string[];

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/api_keys table survives/);
  });
});

describe("the api-keys-user owner", () => {
  it("is valid, stacks on the core and auth alone, and refuses the organization owner", async () => {
    const descriptor = await readDescriptor("api-keys-user");

    await expect(validateRegistryItem(descriptor)).resolves.toMatchObject({
      valid: true,
    });
    // No multitenant, teams or admin: a project with no organizations installs this.
    expect(descriptor.dependsOn).toStrictEqual(["api-keys", "auth"]);
    expect(descriptor.conflictsWith).toStrictEqual(["api-keys-organization"]);
    expect(descriptor.agent).toBeUndefined();
  });

  it("ships the owner file at the path the core's auth.ts patches import", async () => {
    const files = (await readDescriptor("api-keys-user")).files as FileEntry[];

    expect(payload(files)).toStrictEqual([
      {
        path: "files/db/schema/api-keys.ts",
        target: "@db/schema/api-keys.ts",
      },
      {
        path: "files/auth/plugins/api-key.ts",
        target: "@auth/plugins/api-key.ts",
      },
      {
        path: "files/auth/api-key-scopes.ts",
        target: "@auth/api-key-scopes.ts",
      },
      {
        path: "files/auth/api-key-rules.ts",
        target: "@auth/api-key-rules.ts",
      },
      { path: "files/auth/caller.ts", target: "@auth/caller.ts" },
      {
        path: "files/db/seed/api-keys.ts",
        target: "@db/seed/slices/api-keys.ts",
      },
      {
        path: "files/db/column-classes/api-keys.ts",
        target: "@db/column-classes/api-keys.ts",
      },
      {
        path: "files/app/routes/api-keys.tsx",
        target: "@app/routes/api-keys.tsx",
        when: { installed: ["app"] },
      },
      {
        path: "files/e2e/specs/api-keys-journey.spec.ts",
        target: "@e2e/specs/api-keys-journey.spec.ts",
        when: { installed: ["e2e"] },
      },
    ]);
  });

  it("adds one guard to adminAuth alone, and its key to requireUser's resolvers (ADR 0050, ADR 0063)", async () => {
    const rows = (await readDescriptor("api-keys-user")).entries as RowEntry[];

    expect(
      rows.map((row) => [row.table, row.call, row.import?.from])
    ).toStrictEqual([
      ["userCaller.resolvers", "apiKeyUser", "./caller"],
      ["adminAuth.plugins", "apiKeyAdminGuard", "./plugins/api-key"],
      ["app.settings", undefined, "lucide-react"],
    ]);
  });

  it("is named by the core's requiresOneOf and by the organization owner's conflictsWith", async () => {
    expect((await readDescriptor("api-keys")).requiresOneOf).toContain(
      "api-keys-user"
    );
    expect(
      (await readDescriptor("api-keys-organization")).conflictsWith
    ).toContain("api-keys-user");
  });

  it("is the module that fills auth's pre-declared ./caller export", async () => {
    const pkg = JSON.parse(
      await readFile(
        fileURLToPath(new URL("auth/files/package.json", MODULES)),
        "utf-8"
      )
    ) as { exports: Record<string, string> };

    expect(pkg.exports["./caller"]).toBe("./src/caller.ts");
  });
});
