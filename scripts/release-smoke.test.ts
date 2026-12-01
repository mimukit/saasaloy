// Tests for `scripts/release-smoke.ts` (issue #46). The smoke script itself packs, installs
// and drives the CLI, which is minutes of work and not a unit test. What is worth pinning
// here are the two pure decisions it makes before any of that: how it reads its own argv,
// and how it judges the packed manifest.
//
// The `workspace:` assertion is the one with teeth. `npm publish` does not rewrite a
// `workspace:*` range, so one such dependency ships a package that no stranger can install,
// and the failure appears only on someone else's machine. A test that pins the detector is
// cheaper than finding out from a bug report.
//
// It runs on `node:test` under Node's type stripping, like the other maintainer-script
// suites. Run it with `pnpm test:scripts`.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  checkPlanNotes,
  conversionCounts,
  compareSemver,
  expectedNoteIds,
  FULL_SCAFFOLD_CHECKS,
  findRenderErrors,
  findUnknownAliases,
  findWorkspaceDeps,
  fullScaffolds,
  installedAfterUpdate,
  localEnvValue,
  missingEnvKeys,
  parseArgs,
  parsePlanNotes,
  reportPaths,
  previousVersion,
  upgradeAddTarget,
  readNoteFrontmatter,
} from "./release-smoke.ts";

describe("parseArgs", () => {
  it("defaults to wiping the scratch directory", () => {
    assert.deepEqual(parseArgs([]), {
      keep: false,
      unknown: [],
      skippedOnly: false,
      upgradeOnly: false,
    });
  });

  it("accepts --keep", () => {
    assert.deepEqual(parseArgs(["--keep"]), {
      keep: true,
      unknown: [],
      skippedOnly: false,
      upgradeOnly: false,
    });
  });

  // A typo'd flag that silently does nothing is the failure mode worth rejecting: the
  // maintainer thinks the scratch tree survived for inspection, and it did not.
  it("accepts --upgrade-only", () => {
    assert.deepEqual(parseArgs(["--upgrade-only", "--keep"]), {
      keep: true,
      skippedOnly: false,
      unknown: [],
      upgradeOnly: true,
    });
  });

  it("accepts --skipped-only", () => {
    assert.deepEqual(parseArgs(["--skipped-only"]), {
      keep: false,
      skippedOnly: true,
      unknown: [],
      upgradeOnly: false,
    });
  });

  it("reports an unknown flag", () => {
    assert.deepEqual(parseArgs(["--kep"]), {
      keep: false,
      unknown: ["--kep"],
      skippedOnly: false,
      upgradeOnly: false,
    });
  });

  it("reports a stray positional", () => {
    assert.deepEqual(parseArgs(["smoke"]), {
      keep: false,
      unknown: ["smoke"],
      skippedOnly: false,
      upgradeOnly: false,
    });
  });
});

describe("findWorkspaceDeps", () => {
  it("passes a manifest with only registry ranges", () => {
    assert.deepEqual(
      findWorkspaceDeps({
        dependencies: { ajv: "8.17.1" },
        devDependencies: { tsup: "8.5.1" },
      }),
      []
    );
  });

  it("catches a workspace: range in dependencies", () => {
    assert.deepEqual(
      findWorkspaceDeps({ dependencies: { "@repo/ui": "workspace:*" } }),
      ["dependencies.@repo/ui"]
    );
  });

  // devDependencies are stripped from an installed package, but a `workspace:` range there
  // still means the manifest was published straight out of the monorepo without a rewrite,
  // which is the condition this check exists to catch.
  it("catches a workspace: range in devDependencies", () => {
    assert.deepEqual(
      findWorkspaceDeps({
        devDependencies: { "@repo/tsconfig": "workspace:^" },
      }),
      ["devDependencies.@repo/tsconfig"]
    );
  });

  it("catches a workspace: range in peerDependencies and optionalDependencies", () => {
    assert.deepEqual(
      findWorkspaceDeps({
        optionalDependencies: { "@repo/native": "workspace:*" },
        peerDependencies: { "@repo/core": "workspace:*" },
      }),
      ["peerDependencies.@repo/core", "optionalDependencies.@repo/native"]
    );
  });

  it("reports every offender, not just the first", () => {
    assert.deepEqual(
      findWorkspaceDeps({
        dependencies: { "@repo/a": "workspace:*", "@repo/b": "workspace:^" },
      }),
      ["dependencies.@repo/a", "dependencies.@repo/b"]
    );
  });

  it("ignores a package merely named like the protocol", () => {
    assert.deepEqual(
      findWorkspaceDeps({ dependencies: { "workspace-tools": "1.0.0" } }),
      []
    );
  });

  it("tolerates a manifest with no dependency blocks", () => {
    assert.deepEqual(findWorkspaceDeps({ name: "saasaloy" }), []);
  });
});

// Issue #186. The web dev server answered 200 while every React block on the page threw,
// because React reports the fault in the log and Astro still serves the HTML around it. So
// the dev check reads the log as well as the status code, and this pins what it looks for.
describe("findRenderErrors", () => {
  it("passes a clean log", () => {
    assert.deepEqual(
      findRenderErrors(
        [
          " astro  v7.3.5 ready in 8392 ms",
          '{"message":"[200] / 270ms","label":null,"level":"info"}',
        ].join("\n")
      ),
      []
    );
  });

  it("catches React's invalid hook call warning", () => {
    assert.deepEqual(
      findRenderErrors(
        '{"message":"Invalid hook call. Hooks can only be called inside of the body of a function component.","label":"vite","level":"error"}'
      ),
      [
        '{"message":"Invalid hook call. Hooks can only be called inside of the body of a function component.","label":"vite","level":"error"}',
      ]
    );
  });

  // The two-copies fault surfaces as a null dispatcher, whichever hook runs first.
  it("catches a hook read off a null dispatcher", () => {
    assert.deepEqual(
      findRenderErrors(
        [
          "watching for file changes...",
          "TypeError: Cannot read properties of null (reading 'useContext')",
          "TypeError: Cannot read properties of null (reading 'useState')",
        ].join("\n")
      ),
      [
        "TypeError: Cannot read properties of null (reading 'useContext')",
        "TypeError: Cannot read properties of null (reading 'useState')",
      ]
    );
  });

  it("ignores a null read that is not a hook", () => {
    assert.deepEqual(
      findRenderErrors(
        "TypeError: Cannot read properties of null (reading 'length')"
      ),
      []
    );
  });
});

// Issue #152. The lint step must put every module through a real project, and two
// conflicting modules can never share one. Getting this wrong skips a module silently,
// which is the failure the step exists to catch.
describe("fullScaffolds", () => {
  const free = (name: string) => ({ conflictsWith: [], name });

  it("builds one project per conflicting module, each with every free module", () => {
    const scaffolds = fullScaffolds([
      free("auth"),
      { conflictsWith: ["api-keys-user"], name: "api-keys-organization" },
      free("api"),
      { conflictsWith: ["api-keys-organization"], name: "api-keys-user" },
    ]);
    assert.deepEqual(scaffolds, [
      {
        modules: ["api-keys-organization", "api", "auth"],
        name: "full-api-keys-organization",
      },
      { modules: ["api-keys-user", "api", "auth"], name: "full-api-keys-user" },
    ]);
  });

  it("puts every module in at least one project", () => {
    const modules = [
      free("api"),
      { conflictsWith: ["b"], name: "a" },
      { conflictsWith: ["a"], name: "b" },
      free("kv"),
    ];
    const covered = new Set(fullScaffolds(modules).flatMap((s) => s.modules));
    for (const entry of modules) {
      assert.ok(covered.has(entry.name), `${entry.name} is in no project`);
    }
  });

  it("builds one project when nothing conflicts", () => {
    assert.deepEqual(fullScaffolds([free("kv"), free("api")]), [
      { modules: ["api", "kv"], name: "full" },
    ]);
  });

  // `add --yes` refuses a `requiresOneOf` nothing answers, so the driver must lead: the
  // first `add` that reaches `database` has to hold `database-postgres` already.
  it("adds the database driver ahead of every module that reaches database", () => {
    const modules = [
      free("api"),
      {
        ...free("database"),
        dependsOn: ["api"],
        requiresOneOf: ["database-postgres"],
      },
      { ...free("database-postgres"), dependsOn: ["database"] },
      { ...free("auth"), dependsOn: ["database"] },
      {
        ...free("api-keys"),
        dependsOn: ["auth"],
        requiresOneOf: ["api-keys-organization", "api-keys-user"],
      },
      {
        conflictsWith: ["api-keys-user"],
        dependsOn: ["api-keys"],
        name: "api-keys-organization",
      },
      {
        conflictsWith: ["api-keys-organization"],
        dependsOn: ["api-keys"],
        name: "api-keys-user",
      },
    ];
    assert.deepEqual(fullScaffolds(modules), [
      {
        modules: [
          "database-postgres",
          "api-keys-organization",
          "api",
          "api-keys",
          "auth",
          "database",
        ],
        name: "full-api-keys-organization",
      },
      {
        modules: [
          "database-postgres",
          "api-keys-user",
          "api",
          "api-keys",
          "auth",
          "database",
        ],
        name: "full-api-keys-user",
      },
    ]);
  });

  it("leads with the driver when nothing conflicts", () => {
    assert.deepEqual(
      fullScaffolds([
        free("api"),
        { ...free("database"), requiresOneOf: ["database-postgres"] },
        { ...free("database-postgres"), dependsOn: ["database"] },
      ]),
      [{ modules: ["database-postgres", "api", "database"], name: "full" }]
    );
  });

  it("leaves a module out of a project whose choice conflicts with what it depends on", () => {
    const scaffolds = fullScaffolds([
      { conflictsWith: ["b"], name: "a" },
      { conflictsWith: ["a"], name: "b" },
      free("api"),
      { ...free("shop"), dependsOn: ["api", "b"] },
      { ...free("shop-reports"), dependsOn: ["shop"] },
    ]);
    assert.deepEqual(scaffolds, [
      { modules: ["a", "api"], name: "full-a" },
      { modules: ["b", "api", "shop", "shop-reports"], name: "full-b" },
    ]);
  });

  it("honours one-sided conflicts without dropping compatible modules", () => {
    assert.deepEqual(
      fullScaffolds([
        { conflictsWith: ["b"], name: "a" },
        free("b"),
        { conflictsWith: ["b"], name: "c" },
      ]),
      [
        { modules: ["a", "c"], name: "full-a-c" },
        { modules: ["b"], name: "full-b" },
      ]
    );
  });
});

// Issue #298. The upgrade step scaffolds with the release before the packed one, and
// checks the update report's update notes against a table read from the notes on disk.
describe("compareSemver", () => {
  it("orders by major, minor and patch as numbers", () => {
    assert.ok(compareSemver("0.10.0", "0.9.1") > 0);
    assert.ok(compareSemver("1.0.0", "0.99.99") > 0);
    assert.equal(compareSemver("0.8.0", "0.8.0"), 0);
  });

  it("puts a prerelease below its release", () => {
    assert.ok(compareSemver("0.9.0-rc.1", "0.9.0") < 0);
    assert.ok(compareSemver("0.9.0-rc.1", "0.8.0") > 0);
  });

  it("refuses a version that is not semver", () => {
    assert.throws(() => compareSemver("main", "0.8.0"), /not a semver/);
  });
});

describe("upgradeAddTarget", () => {
  it("pins the module to the tag of a release before 0.10.0", () => {
    assert.equal(
      upgradeAddTarget("0.9.0", "email-react"),
      "mimukit/saasaloy@v0.9.0/email-react"
    );
  });

  it("names the module bare from 0.10.0, which refuses a pin", () => {
    assert.equal(upgradeAddTarget("0.10.0", "email-react"), "email-react");
    assert.equal(upgradeAddTarget("0.11.0", "admin"), "admin");
  });
});

describe("previousVersion", () => {
  const published = ["0.1.0", "0.6.1", "0.7.0", "0.8.0"];

  it("picks the newest release below the packed version", () => {
    assert.equal(previousVersion(published, "0.8.0"), "0.7.0");
  });

  it("picks the latest release when the packed version is not published yet", () => {
    assert.equal(previousVersion(published, "0.9.0"), "0.8.0");
  });

  it("compares as numbers, not text", () => {
    assert.equal(previousVersion(["0.9.0", "0.10.0"], "0.11.0"), "0.10.0");
  });

  it("skips prereleases and labels that are not semver", () => {
    assert.equal(
      previousVersion(["0.7.0", "0.8.0-rc.1", "next"], "0.8.0"),
      "0.7.0"
    );
  });

  it("returns undefined when nothing is older", () => {
    assert.equal(previousVersion(["0.8.0"], "0.8.0"), undefined);
  });
});

describe("readNoteFrontmatter", () => {
  it("reads a base note's version", () => {
    assert.deepEqual(
      readNoteFrontmatter(
        "---\ntitle: Brand\nversion: 0.8.0\n---\n\n## What update does\n"
      ),
      { version: "0.8.0" }
    );
  });

  it("reads `when.installed` as a block list", () => {
    assert.deepEqual(
      readNoteFrontmatter(
        "---\ntitle: Kit\nwhen:\n  installed:\n    - admin\n    - auth\n---\nbody\n"
      ),
      { when: { installed: ["admin", "auth"], testing: false } }
    );
  });

  it("reads `when` as a flow map with `testing`", () => {
    assert.deepEqual(
      readNoteFrontmatter(
        '---\ntitle: Kit\nwhen: { installed: [admin, "auth"], testing: true }\n---\n'
      ),
      { when: { installed: ["admin", "auth"], testing: true } }
    );
  });

  it("refuses a `when` key it cannot judge", () => {
    assert.throws(
      () =>
        readNoteFrontmatter("---\ntitle: X\nwhen:\n  driver: postgres\n---\n"),
      /when\.driver/
    );
  });

  it("refuses a note with no frontmatter", () => {
    assert.throws(
      () => readNoteFrontmatter("## What update does\n"),
      /no frontmatter/
    );
  });
});

describe("installedAfterUpdate", () => {
  it("adds every dependency a new descriptor gained", () => {
    const installed = installedAfterUpdate(
      ["api", "auth", "admin"],
      new Map([
        ["admin", ["api", "auth", "shell"]],
        ["shell", ["logger"]],
      ])
    );
    assert.deepEqual([...installed].toSorted(), [
      "admin",
      "api",
      "auth",
      "logger",
      "shell",
    ]);
  });
});

describe("expectedNoteIds", () => {
  const notes = [
    { id: "base/0001-brand-css", version: "0.8.0" },
    { id: "base/0002-later", version: "0.9.0" },
    { id: "base/0000-older", version: "0.7.0" },
    { id: "api/0001-app-origin" },
    { id: "kv/0001-not-installed" },
    {
      id: "shell/0001-admin-kit-move",
      when: { installed: ["admin"], testing: false },
    },
    {
      id: "shell/0002-needs-subscription",
      when: { installed: ["subscription"], testing: false },
    },
    { id: "shell/0003-tests", when: { installed: [], testing: true } },
  ];
  const installed = new Set(["api", "admin", "shell"]);
  const fresh = { installed: new Set<string>(), noteIds: new Set<string>() };

  it("takes base notes in (previous, packed] and the notes of installed modules", () => {
    assert.deepEqual(
      expectedNoteIds(
        notes,
        { packed: "0.8.0", previous: "0.7.0" },
        installed,
        "off",
        fresh
      ),
      [
        "api/0001-app-origin",
        "base/0001-brand-css",
        "shell/0001-admin-kit-move",
      ]
    );
  });

  it("keeps a `when.testing` note when testing is on", () => {
    assert.ok(
      expectedNoteIds(
        notes,
        { packed: "0.8.0", previous: "0.7.0" },
        installed,
        "tdd",
        fresh
      ).includes("shell/0003-tests")
    );
  });

  // Plan 0116: a module the project held before the update owes only the notes its old
  // release did not ship; a module the update installs owes every note.
  it("drops a module note the previous release already shipped to an installed module", () => {
    const ids = expectedNoteIds(
      notes,
      { packed: "0.8.0", previous: "0.7.0" },
      installed,
      "off",
      {
        installed: new Set(["api"]),
        noteIds: new Set(["api/0001-app-origin", "shell/0001-admin-kit-move"]),
      }
    );
    assert.ok(!ids.includes("api/0001-app-origin"));
    assert.ok(ids.includes("shell/0001-admin-kit-move"));
  });
});

describe("parsePlanNotes", () => {
  const plan = [
    "# saasaloy update 0.7.0 → 0.8.0",
    "",
    "## Update notes",
    "",
    "### base/0001-brand-css: Move the web tokens from web.css into brand.css",
    "",
    "#### What update does",
    "",
    "```md",
    "### fake/0009-in-a-fence: not a note",
    "## Not the end",
    "```",
    "",
    "### shell/0001-admin-kit-move: The admin ui kit moves into the shell module",
    "### Notes that may apply",
    "",
    "#### api/0001-app-origin: The api allows the app origin",
    "##### What update does",
    "#### email-react/0001-preview-port: The email preview moves",
    "### When a note is done",
    "",
    "```sh",
    "saasaloy update \\",
    "  --done api/0001-app-origin --yes",
    "```",
    "",
    "## base",
    "",
    "### base/0002-after-the-section: not a note",
  ].join("\n");

  it("splits the ids into placed and may apply", () => {
    assert.deepEqual(parsePlanNotes(plan), {
      mayApply: ["api/0001-app-origin", "email-react/0001-preview-port"],
      placed: ["base/0001-brand-css", "shell/0001-admin-kit-move"],
    });
  });

  it("finds nothing in a plan with no notes section", () => {
    assert.deepEqual(
      parsePlanNotes("# saasaloy update 0.7.0 → 0.8.0\n\n## Warnings\n"),
      {
        mayApply: [],
        placed: [],
      }
    );
  });
});

describe("checkPlanNotes", () => {
  it("passes when both groups together hold every expected id", () => {
    assert.deepEqual(
      checkPlanNotes(["api/0001-app-origin", "base/0001-brand-css"], {
        mayApply: ["api/0001-app-origin"],
        placed: ["base/0001-brand-css"],
      }),
      []
    );
  });

  it("names each missing id", () => {
    assert.deepEqual(
      checkPlanNotes(["api/0001-app-origin", "auth/0001-app-origin"], {
        mayApply: ["api/0001-app-origin"],
        placed: [],
      }),
      ["missing auth/0001-app-origin"]
    );
  });

  it("names an id no rule expects", () => {
    assert.deepEqual(
      checkPlanNotes([], {
        mayApply: [],
        placed: ["shell/0001-admin-kit-move"],
      }),
      ["unexpected shell/0001-admin-kit-move"]
    );
  });
});

describe("conversionCounts", () => {
  it("reads the counts of the conversion line", () => {
    assert.deepEqual(
      conversionCounts(
        "◇  Converting a version 1 project: found the base of 41 of 42 tracked files."
      ),
      { found: 41, tracked: 42 }
    );
  });

  it("is undefined when no conversion ran", () => {
    assert.equal(conversionCounts("Updated to 0.10.0."), undefined);
  });
});

describe("reportPaths", () => {
  const report = [
    "# saasaloy update 0.5.0 → 0.10.0",
    "",
    "## Files with conflict markers",
    "",
    "- `AGENTS.md`: 2 conflicts",
    "",
    "## Left deleted",
    "",
    "- `packages/ui/src/blocks/faq.tsx`: `saasaloy update --restore packages/ui/src/blocks/faq.tsx` writes it again",
    "",
    "Run `pnpm install`, then `pnpm check`, to typecheck and test the result.",
  ].join("\n");

  it("lists the paths under one section and no other", () => {
    assert.deepEqual(reportPaths(report, "Left deleted"), [
      "packages/ui/src/blocks/faq.tsx",
    ]);
    assert.deepEqual(reportPaths(report, "Files with conflict markers"), [
      "AGENTS.md",
    ]);
  });

  it("is empty for a section the report leaves out", () => {
    assert.deepEqual(reportPaths(report, "Kept, no longer tracked"), []);
  });
});

describe("findUnknownAliases", () => {
  it("returns each line that reports an unknown alias", () => {
    const line =
      '└  Unknown alias "@config" in target "@config/sections/auth.ts". Known aliases: @web, @ui.';
    assert.deepEqual(findUnknownAliases(`plan\n${line}\ndone`), [line]);
  });

  it("returns nothing for a clean run", () => {
    assert.deepEqual(
      findUnknownAliases("alias  @config → packages/config/src"),
      []
    );
  });
});

// Issue #220. A module's files only typecheck inside a scaffolded project, so dropping
// `typecheck` from this list lets a type error ship to every new project again. `lint`
// stays first: it is the cheaper check, and it fails on a formatting slip. `test` and
// `build` came with issue #347: a module's route tests and each app's build only run
// inside a project, and a scaffold that lints and typechecks can still fail both.
describe("FULL_SCAFFOLD_CHECKS", () => {
  it("lints, typechecks, tests, then builds every full scaffold", () => {
    assert.deepEqual(FULL_SCAFFOLD_CHECKS, [
      "lint",
      "typecheck",
      "test",
      "build",
    ]);
  });
});

// Issue #347. A full scaffold installs every module, and `pnpm env:setup` refuses while a
// key has no value. The smoke reads the keys from its message and fills each one.
describe("missingEnvKeys", () => {
  it("reads the keys env:setup names, for every service", () => {
    const output = [
      "$ node packages/env/scripts/env-setup.ts",
      'api has no value for EMAIL_FROM, EMAIL_PROVIDER. Set them at the value source, or mark them "# Blank on purpose" in packages/env/.env.example.',
      "web has no value for PUBLIC_SHOP_URL. Set it at the value source.",
    ].join("\n");
    assert.deepEqual(missingEnvKeys(output), [
      "EMAIL_FROM",
      "EMAIL_PROVIDER",
      "PUBLIC_SHOP_URL",
    ]);
  });

  it("reads a conditional key without its condition label", () => {
    const output =
      'api has no value for EMAIL_FROM (required: EMAIL_PROVIDER!=console), EMAIL_PROVIDER, PLUNK_API_KEY (required: EMAIL_PROVIDER=plunk). Set them at the value source, or mark them "# Blank on purpose" in packages/env/.env.example.';
    assert.deepEqual(missingEnvKeys(output), [
      "EMAIL_FROM",
      "EMAIL_PROVIDER",
      "PLUNK_API_KEY",
    ]);
  });

  it("names a key two services miss once", () => {
    const output =
      "api has no value for KV_PROVIDER.\nadmin has no value for KV_PROVIDER.";
    assert.deepEqual(missingEnvKeys(output), ["KV_PROVIDER"]);
  });

  it("finds nothing in a run that names no key", () => {
    assert.deepEqual(missingEnvKeys("Error: ENOENT"), []);
  });
});

describe("localEnvValue", () => {
  const modules = [
    "ai-gateway",
    "ai-mock",
    "email-console",
    "kv-memory",
    "kv-upstash",
    "payment-console",
  ];

  it("gives a provider key the registry's console provider", () => {
    assert.equal(localEnvValue("EMAIL_PROVIDER", modules), "console");
    assert.equal(localEnvValue("PAYMENT_PROVIDER", modules), "console");
  });

  it("gives a provider key the memory provider when there is no console one", () => {
    assert.equal(localEnvValue("KV_PROVIDER", modules), "memory");
  });

  it("gives a provider key the mock provider when there is no console or memory one", () => {
    assert.equal(localEnvValue("AI_PROVIDER", modules), "mock");
  });

  it("gives no value to a provider key with no local provider", () => {
    assert.equal(localEnvValue("SEARCH_PROVIDER", modules), undefined);
  });

  it("gives an email key an address on a reserved domain", () => {
    assert.equal(localEnvValue("EMAIL_FROM", modules), "hello@example.test");
    assert.equal(
      localEnvValue("SSLCOMMERZ_RECEIPT_EMAIL", modules),
      "hello@example.test"
    );
  });

  it("gives a URL key an origin on a reserved domain", () => {
    assert.equal(
      localEnvValue("UPSTASH_REDIS_REST_URL", modules),
      "https://example.test"
    );
  });

  it("gives any other key a placeholder long enough for a signing secret", () => {
    const value = localEnvValue("STORAGE_URL_SECRET", modules) ?? "";
    assert.ok(value.length >= 32, value);
    assert.equal(localEnvValue("KV_KEY_PREFIX", modules), value);
  });
});
