import { execFileSync } from "node:child_process";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import cliPackage from "../../package.json" with { type: "json" };
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { EXIT_OK, EXIT_REFUSED } from "../lib/exit.js";
import { GITHUB_API_ENV, REGISTRY_ENV } from "../lib/registry.js";
import { stripAnsi } from "../lib/tui.js";
import {
  fixtureModule,
  startGithubFixture,
} from "../../test/support/github-fixture.js";
import { runJson } from "../../test/support/json-run.js";
import { parseArgs, renderPending, runEnv, writeAnswers } from "./env.js";

// `env` is driven here through a real project on disk and a local registry, which keeps
// it offline. The prompt loop itself needs a terminal no test process has, so the run
// under test is the non-interactive one — the same path `--check` takes — and the write
// half is driven directly through `writeAnswers`. Between them they pin what the command
// promises: one target file, that a set value is never touched, and that a target git
// would commit stops the run before a single prompt.

/** The one file every answer lands in. */
const LOCAL = "packages/env/.env";

const ORIGINAL_CWD = process.cwd();
const USAGE_LINE =
  "saasaloy env [--check [--json]] [--from-file <path>]... [--set KEY=VALUE]...";

/** The env stanza of the base template's `_gitignore`, which is what makes writing safe. */
const GITIGNORE = [
  ".env",
  ".env.*",
  "!.env.example",
  ".dev.vars",
  ".dev.vars.*",
  "!.dev.vars.example",
].join("\n");

const PUBLIC_DESCRIPTION = "Base URL of the API this app talks to.";
const SECRET_DESCRIPTION = "Server-side API key for Plunk.";

let project: string;
let registry: string;

async function put(rel: string, content: string): Promise<void> {
  const abs = join(project, ...rel.split("/"));
  await mkdir(join(abs, ".."), { recursive: true });
  await writeFile(abs, content, "utf-8");
}

async function readProject(rel: string): Promise<string> {
  return readFile(join(project, ...rel.split("/")), "utf-8");
}

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), "saasaloy-env-"));
  registry = await mkdtemp(join(tmpdir(), "saasaloy-env-reg-"));

  await mkdir(join(project, ".git"), { recursive: true });
  await put(".gitignore", GITIGNORE);
  await put("package.json", "{}");
  await put(
    "saasaloy.json",
    JSON.stringify({
      aliases: {
        "@api": "apps/api/src",
        "@email": "packages/email/src",
        "@web": "apps/web/src",
      },
      base: "web",
      installed: ["waitlist", "email-plunk"],
    })
  );
  for (const workspace of ["apps/api", "apps/web", "packages/email"]) {
    await put(`${workspace}/package.json`, "{}");
  }
  // Both apps carry a wrangler config; only the api workspace is the Worker.
  await put("apps/api/wrangler.jsonc", "{}");
  await put("apps/web/wrangler.jsonc", "{}");
  await put(
    ".saasaloy/manifest.json",
    JSON.stringify({
      links: {},
      managed: {
        "apps/api/src/routes/waitlist.ts": {
          hash: "a".repeat(64),
          module: "waitlist",
        },
        "apps/web/src/components/WaitlistForm.tsx": {
          hash: "b".repeat(64),
          module: "waitlist",
        },
        "packages/email/src/providers/plunk.ts": {
          hash: "c".repeat(64),
          module: "email-plunk",
        },
      },
      patches: [],
      removeWarnings: {},
    })
  );

  const descriptors = {
    "email-plunk": {
      devVars: { PLUNK_API_KEY: "dev-key" },
      envVars: { PLUNK_API_KEY: SECRET_DESCRIPTION },
      name: "email-plunk",
      type: "saasaloy:capability",
    },
    waitlist: {
      envVars: { PUBLIC_API_URL: PUBLIC_DESCRIPTION },
      name: "waitlist",
      type: "saasaloy:feature",
    },
  };
  for (const [name, item] of Object.entries(descriptors)) {
    await mkdir(join(registry, name), { recursive: true });
    await writeFile(
      join(registry, name, "registry-item.json"),
      JSON.stringify(item),
      "utf-8"
    );
  }

  process.env[REGISTRY_ENV] = registry;
  process.chdir(project);
});

afterEach(async () => {
  process.chdir(ORIGINAL_CWD);
  delete process.env[REGISTRY_ENV];
  await rm(project, { force: true, recursive: true });
  await rm(registry, { force: true, recursive: true });
});

afterAll(() => {
  process.chdir(ORIGINAL_CWD);
});

/** `runEnv` with stdout captured, so the clack rail can be read back. */
async function run(args: string[]): Promise<{ code: number; out: string }> {
  const chunks: string[] = [];
  const originalWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk: string | Uint8Array) => {
    chunks.push(stripAnsi(String(chunk)));
    return true;
  };
  try {
    return { code: await runEnv(args), out: chunks.join("") };
  } finally {
    process.stdout.write = originalWrite;
  }
}

describe(parseArgs, () => {
  it("reads --check", () => {
    expect(parseArgs(["--check"])).toStrictEqual({
      check: true,
      fromFiles: [],
      json: false,
      sets: [],
      unknown: [],
    });
  });

  it("reads --set and --from-file in both forms, repeatable (#223)", () => {
    expect(
      parseArgs([
        "--set",
        "A=1",
        "--set=B=x=y",
        "--from-file",
        "one.env",
        "--from-file=two.env",
      ])
    ).toStrictEqual({
      check: false,
      fromFiles: ["one.env", "two.env"],
      json: false,
      sets: [
        ["A", "1"],
        ["B", "x=y"],
      ],
      unknown: [],
    });
  });

  it("reports a --set with no key, no value, or no argument", () => {
    expect(parseArgs(["--set", "A"]).unknown).toStrictEqual([
      "--set A (needs KEY=VALUE)",
    ]);
    expect(parseArgs(["--set", "A="]).unknown).toStrictEqual([
      "--set A= (has no value)",
    ]);
    expect(parseArgs(["--set", "--check"]).unknown).toStrictEqual([
      "--set (needs a value)",
    ]);
    expect(parseArgs(["--from-file="]).unknown).toStrictEqual([
      "--from-file (needs a value)",
    ]);
  });

  it("reports an unknown flag and a stray positional", () => {
    expect(parseArgs(["--nope", "waitlist"]).unknown).toStrictEqual([
      "--nope",
      "waitlist",
    ]);
  });
});

describe(renderPending, () => {
  const declaration = {
    description: PUBLIC_DESCRIPTION,
    module: "waitlist",
    name: "PUBLIC_API_URL",
  };

  it("names the variable and the module that declared it", () => {
    const out = stripAnsi(renderPending([{ declaration }]).join("\n"));

    expect(out).toContain("PUBLIC_API_URL");
    expect(out).toContain("declared by waitlist");
  });
});

describe(runEnv, () => {
  it("refuses an unknown flag and quotes the usage line", async () => {
    const { code, out } = await run(["--nope"]);

    expect(code).toBe(EXIT_REFUSED);
    expect(out).toContain("--nope");
    expect(out).toContain(USAGE_LINE);
  });

  it("reports every missing variable without prompting", async () => {
    const { code, out } = await run(["--check"]);

    expect(code).toBe(EXIT_REFUSED);
    expect(out).toContain("PUBLIC_API_URL");
    expect(out).toContain("PLUNK_API_KEY");
    expect(out).toContain("2 variables still unset");
  });

  it("prints the production secrets as commands and runs nothing", async () => {
    const { out } = await run(["--check"]);

    expect(out).toContain("wrangler secret put PLUNK_API_KEY");
    // A public value is bundled at build time; there is no secret to put.
    expect(out).not.toContain("wrangler secret put PUBLIC_API_URL");
    expect(out).toContain("Printed, never run");
  });

  it("treats a set value as answered and exits 0 once nothing is left", async () => {
    await put(
      LOCAL,
      "PUBLIC_API_URL=https://api.example.com\nPLUNK_API_KEY=keep-me\n"
    );

    const { code, out } = await run(["--check"]);

    expect(code).toBe(EXIT_OK);
    expect(out).toContain("Every declared variable is set");
    await expect(readProject(LOCAL)).resolves.toContain(
      "PLUNK_API_KEY=keep-me"
    );
  });

  it("treats a blank value as unset", async () => {
    await put(LOCAL, "PLUNK_API_KEY=\n");

    const { code, out } = await run(["--check"]);

    expect(code).toBe(EXIT_REFUSED);
    expect(out).toContain("PLUNK_API_KEY");
  });

  it("refuses when the target file is not gitignored, and writes nothing", async () => {
    await put(".gitignore", "node_modules\n");

    const { code, out } = await run(["--check"]);

    expect(code).toBe(EXIT_REFUSED);
    expect(out).toContain(LOCAL);
    expect(out).toContain("isn't gitignored");
    await expect(readProject(LOCAL)).rejects.toThrow("ENOENT");
  });

  it("refuses when the project is not a git repository at all", async () => {
    await rm(join(project, ".git"), { force: true, recursive: true });

    const { code, out } = await run([]);

    expect(code).toBe(EXIT_REFUSED);
    expect(out).toContain("isn't gitignored");
  });

  it("says so when no installed module declares a variable", async () => {
    await put(
      "saasaloy.json",
      JSON.stringify({ aliases: {}, base: "web", installed: [] })
    );

    const { code, out } = await run(["--check"]);

    expect(code).toBe(EXIT_OK);
    expect(out).toContain("No module declares an environment variable");
  });

  it("asks once for a variable two modules declare", async () => {
    await writeFile(
      join(registry, "email-plunk", "registry-item.json"),
      JSON.stringify({
        envVars: { PUBLIC_API_URL: "A second module's wording." },
        name: "email-plunk",
        type: "saasaloy:capability",
      }),
      "utf-8"
    );

    const { out } = await run(["--check"]);

    expect(out).toContain("1 variable still unset");
    expect(out).toContain("declared by waitlist");
  });
});

// #223: the flags that answer the prompts, so an agent with no terminal can fill the file.
describe("runEnv — --set and --from-file (#223)", () => {
  it("writes every --set value with no prompt and exits 0", async () => {
    const { code, out } = await run([
      "--set",
      "PUBLIC_API_URL=https://api.example.com",
      "--set",
      "PLUNK_API_KEY=live-key",
    ]);

    expect(code).toBe(EXIT_OK);
    expect(out).toContain("Every declared variable is set");
    await expect(readProject(LOCAL)).resolves.toBe(
      "PUBLIC_API_URL=https://api.example.com\nPLUNK_API_KEY=live-key\n"
    );
  });

  it("reads a dotenv file, and a later --set beats the file", async () => {
    await put(
      "values.env",
      "# from the vault\n\nPLUNK_API_KEY=file-key\nPUBLIC_API_URL=\n"
    );

    const { code } = await run([
      "--from-file",
      "values.env",
      "--set",
      "PLUNK_API_KEY=flag-key",
    ]);

    expect(code).toBe(EXIT_OK);
    // The empty `PUBLIC_API_URL=` in the file is skipped, not written as a blank.
    await expect(readProject(LOCAL)).resolves.toBe("PLUNK_API_KEY=flag-key\n");
  });

  it("replaces a value the file already holds and keeps every other line", async () => {
    await put(LOCAL, "# mine\nPLUNK_API_KEY=old-key\nEXTRA=keep\n");

    const { code } = await run(["--set", "PLUNK_API_KEY=new-key"]);

    expect(code).toBe(EXIT_OK);
    await expect(readProject(LOCAL)).resolves.toBe(
      "# mine\nPLUNK_API_KEY=new-key\nEXTRA=keep\n"
    );
  });

  it("warns about a key still unset and still exits 0", async () => {
    const { code, out } = await run(["--set", "PLUNK_API_KEY=k"]);

    expect(code).toBe(EXIT_OK);
    expect(out).toContain("Still unset: PUBLIC_API_URL");
  });

  it("refuses a key no installed module declares, names it, and writes nothing", async () => {
    await put("values.env", "PLUNK_API_KEY=k\nTYPO_KEY=x\n");

    const { code, out } = await run([
      "--from-file",
      "values.env",
      "--set",
      "OTHER_TYPO=y",
    ]);

    expect(code).toBe(EXIT_REFUSED);
    expect(out).toContain("TYPO_KEY, OTHER_TYPO");
    await expect(readProject(LOCAL)).rejects.toThrow("ENOENT");
  });

  it("accepts a key the base's key list holds, such as PUBLIC_SITE_URL", async () => {
    await put(
      "packages/env/.env.example",
      "# @services web\nPUBLIC_SITE_URL=http://localhost:3000\n"
    );
    await put("values.env", "PUBLIC_SITE_URL=https://shop.example.com\n");

    const { code } = await run(["--from-file", "values.env"]);

    expect(code).toBe(EXIT_OK);
    await expect(readProject(LOCAL)).resolves.toBe(
      "PUBLIC_SITE_URL=https://shop.example.com\n"
    );
  });

  it("accepts a base key before any module is installed", async () => {
    await put(
      "saasaloy.json",
      JSON.stringify({ aliases: {}, base: "web", installed: [] })
    );
    await put(
      "packages/env/.env.example",
      "# @services web\nPUBLIC_SITE_URL=http://localhost:3000\n"
    );

    const { code } = await run(["--set", "PUBLIC_SITE_URL=https://a.example"]);

    expect(code).toBe(EXIT_OK);
    await expect(readProject(LOCAL)).resolves.toBe(
      "PUBLIC_SITE_URL=https://a.example\n"
    );
  });

  it("still refuses a key neither a module nor the key list declares", async () => {
    await put(
      "packages/env/.env.example",
      "# @services web\nPUBLIC_SITE_URL=http://localhost:3000\n"
    );

    const { code, out } = await run([
      "--set",
      "PUBLIC_SITE_URL=https://a.example",
      "--set",
      "TYPO_KEY=x",
    ]);

    expect(code).toBe(EXIT_REFUSED);
    expect(out).toContain("TYPO_KEY");
    expect(out).not.toContain("PUBLIC_SITE_URL —");
    await expect(readProject(LOCAL)).rejects.toThrow("ENOENT");
  });

  it("refuses when the target file is not gitignored, and writes nothing", async () => {
    await put(".gitignore", "node_modules\n");

    const { code, out } = await run(["--set", "PLUNK_API_KEY=k"]);

    expect(code).toBe(EXIT_REFUSED);
    expect(out).toContain("isn't gitignored");
    await expect(readProject(LOCAL)).rejects.toThrow("ENOENT");
  });

  it("refuses --check beside --set", async () => {
    const { code, out } = await run(["--check", "--set", "PLUNK_API_KEY=k"]);

    expect(code).toBe(EXIT_REFUSED);
    expect(out).toContain("pass one or the other");
    await expect(readProject(LOCAL)).rejects.toThrow("ENOENT");
  });

  it("refuses a --from-file it cannot read", async () => {
    const { code, out } = await run(["--from-file", "missing.env"]);

    expect(code).toBe(EXIT_REFUSED);
    expect(out).toContain("--from-file missing.env could not be read");
  });
});

// `--check --json` (#223): the report as data, the exit code unchanged.
describe("runEnv — in a linked worktree", () => {
  const git = (...args: string[]): void => {
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args],
      { cwd: project, stdio: "ignore" }
    );
  };
  let worktree: string;

  beforeEach(async () => {
    await rm(join(project, ".git"), { recursive: true });
    git("init", "--initial-branch=main");
    git("add", "-A");
    git("commit", "-m", "init");
    worktree = join(
      await realpath(await mkdtemp(join(tmpdir(), "saasaloy-env-tree-"))),
      "tree"
    );
    git("worktree", "add", "-b", "feature", worktree);
    await put(LOCAL, "KEEP_ME=yes\n");
    await mkdir(join(worktree, "packages/env"), { recursive: true });
    process.chdir(worktree);
  });

  afterEach(async () => {
    process.chdir(ORIGINAL_CWD);
    await rm(join(worktree, ".."), { force: true, recursive: true });
  });

  it("writes through the .env link the worktree setup makes, and keeps the link", async () => {
    await symlink(join(project, LOCAL), join(worktree, LOCAL));

    const { code } = await run(["--set", "PLUNK_API_KEY=k"]);

    expect(code).toBe(EXIT_OK);
    await expect(readProject(LOCAL)).resolves.toBe(
      "KEEP_ME=yes\nPLUNK_API_KEY=k\n"
    );

    const link = await lstat(join(worktree, LOCAL));

    expect(link.isSymbolicLink()).toBeTruthy();
  });

  it("refuses when the main checkout does not ignore the file", async () => {
    await symlink(join(project, LOCAL), join(worktree, LOCAL));
    await put(".gitignore", "node_modules\n");

    const { code } = await run(["--set", "PLUNK_API_KEY=k"]);

    expect(code).toBe(EXIT_REFUSED);
    await expect(readProject(LOCAL)).resolves.toBe("KEEP_ME=yes\n");
  });

  it("still refuses a .env linked anywhere else", async () => {
    const outside = join(worktree, "..", "outside");
    await writeFile(outside, "KEEP_ME=yes\n", "utf-8");
    await symlink(outside, join(worktree, LOCAL));

    const { code } = await run(["--set", "PLUNK_API_KEY=k"]);

    expect(code).toBe(EXIT_REFUSED);
    await expect(readFile(outside, "utf-8")).resolves.toBe("KEEP_ME=yes\n");
  });
});

describe("runEnv --check --json (#223)", () => {
  it("prints every declared variable, the missing ones, and the secret commands", async () => {
    await put(LOCAL, "PUBLIC_API_URL=https://api.example.com\n");

    const { code, doc, err } = await runJson(runEnv, ["--check", "--json"]);

    expect(code).toBe(EXIT_REFUSED);
    expect(doc).toStrictEqual({
      missing: ["PLUNK_API_KEY"],
      // The fixture project has no key list, so neither name reaches a service.
      notInKeyList: ["PUBLIC_API_URL", "PLUNK_API_KEY"],
      // The same lines the Production secrets note prints, its comment line included.
      productionSecrets: [
        "# from the Worker's workspace, e.g. apps/api",
        "wrangler secret put PLUNK_API_KEY",
      ],
      schemaVersion: 1,
      skipped: [],
      variables: [
        {
          description: PUBLIC_DESCRIPTION,
          module: "waitlist",
          name: "PUBLIC_API_URL",
          set: true,
        },
        {
          description: SECRET_DESCRIPTION,
          module: "email-plunk",
          name: "PLUNK_API_KEY",
          set: false,
        },
      ],
    });
    expect(err).toContain("1 variable still unset");
  });

  it("exits 0 with an empty missing list once everything is set", async () => {
    await put(LOCAL, "PUBLIC_API_URL=https://a.example\nPLUNK_API_KEY=k\n");

    const { code, doc } = await runJson(runEnv, ["--check", "--json"]);

    expect(code).toBe(EXIT_OK);
    expect(doc.missing).toStrictEqual([]);
  });

  it("refuses --json without --check, with an error document", async () => {
    const { code, doc } = await runJson(runEnv, ["--json"]);

    expect(code).toBe(EXIT_REFUSED);
    expect(doc).toMatchObject({
      error: {
        exitCode: 2,
        message: expect.stringContaining("--check --json"),
      },
    });
    await expect(readProject(LOCAL)).rejects.toThrow("ENOENT");
  });
});

// `env` reads each installed module's descriptor at the commit its lock entry resolved,
// which may be a release older than this CLI. A descriptor of such a release may carry a
// key the schema has since retired, so that read translates it rather than skipping the
// module (plan 0117, "Old descriptors at an old ref").
describe("runEnv — a descriptor read at the commit the lock pinned", () => {
  const PINNED = "abcdef0123456789abcdef0123456789abcdef01";
  let fixture: Awaited<ReturnType<typeof startGithubFixture>>;
  let gigetCache: string;
  const saved: Record<string, string | undefined> = {};

  beforeEach(async () => {
    for (const key of ["XDG_CACHE_HOME", "GITHUB_TOKEN", "GIGET_AUTH"]) {
      saved[key] = process.env[key];
    }
    gigetCache = await mkdtemp(join(tmpdir(), "saasaloy-env-giget-"));
    process.env.XDG_CACHE_HOME = gigetCache;
    delete process.env.GITHUB_TOKEN;
    delete process.env.GIGET_AUTH;
    // The released `waitlist` shipped a file gated by the retired `onlyWith`.
    fixture = await startGithubFixture({
      modules: {
        waitlist: fixtureModule("waitlist", {
          envVars: { PUBLIC_API_URL: PUBLIC_DESCRIPTION },
          files: [
            {
              onlyWith: "database-postgres",
              path: "files/waitlist.ts",
              target: "@web/waitlist.ts",
            },
          ],
        }),
      },
      sha: PINNED,
    });
    process.env[GITHUB_API_ENV] = fixture.url;
    process.env.GIGET_GITHUB_URL = fixture.url;
    delete process.env[REGISTRY_ENV];
    await put(
      "saasaloy.json",
      JSON.stringify({ aliases: {}, base: "web", installed: ["waitlist"] })
    );
    await put(
      "saasaloy-lock.json",
      JSON.stringify({
        lockfileVersion: 1,
        modules: {
          waitlist: {
            ref: "v0.9.0",
            resolved: PINNED,
            source: "mimukit/saasaloy",
          },
        },
      })
    );
  });

  afterEach(async () => {
    await fixture.close();
    delete process.env[GITHUB_API_ENV];
    delete process.env.GIGET_GITHUB_URL;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    await rm(gigetCache, { force: true, recursive: true });
  });

  it("reads the module's variables and skips nothing", async () => {
    const { doc } = await runJson(runEnv, ["--check", "--json"]);

    expect(doc.skipped).toStrictEqual([]);
    expect(doc.variables).toStrictEqual([
      {
        description: PUBLIC_DESCRIPTION,
        module: "waitlist",
        name: "PUBLIC_API_URL",
        set: false,
      },
    ]);
  });

  it("refuses the retired key in a pin at this CLI's own release", async () => {
    await put(
      "saasaloy-lock.json",
      JSON.stringify({
        lockfileVersion: 1,
        modules: {
          waitlist: {
            ref: `v${cliPackage.version}`,
            resolved: PINNED,
            source: "mimukit/saasaloy",
          },
        },
      })
    );

    const { doc } = await runJson(runEnv, ["--check", "--json"]);

    expect(doc.variables).toStrictEqual([]);
    expect(doc.skipped).toStrictEqual([expect.stringContaining("onlyWith")]);
  });
});

describe(writeAnswers, () => {
  it("appends every answer to the one local value file", async () => {
    await put(LOCAL, "# existing\nKEEP_ME=yes\n");

    const written = await writeAnswers(
      project,
      [
        ["PLUNK_API_KEY", "live-key"],
        ["PUBLIC_API_URL", "https://api.example.com"],
      ],
      "# existing\nKEEP_ME=yes\n"
    );

    expect(written).toBe(2);
    await expect(readProject(LOCAL)).resolves.toBe(
      "# existing\nKEEP_ME=yes\nPLUNK_API_KEY=live-key\nPUBLIC_API_URL=https://api.example.com\n"
    );
  });

  it("creates the file when there was none", async () => {
    await expect(writeAnswers(project, [["PLUNK_API_KEY", "k"]])).resolves.toBe(
      1
    );
    await expect(readProject(LOCAL)).resolves.toBe("PLUNK_API_KEY=k\n");
  });

  it("writes nothing when there is nothing to add", async () => {
    await expect(writeAnswers(project, [])).resolves.toBe(0);
    await expect(readProject(LOCAL)).rejects.toThrow("ENOENT");
  });
});
