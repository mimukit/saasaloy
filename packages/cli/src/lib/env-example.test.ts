import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BLANK_ON_PURPOSE,
  GENERATE_LOCAL,
  ENV_EXAMPLE,
  isPublicVar,
  parseEnvExample,
  renderEnvExample,
  REQUIRED_WHEN,
  servicesFor,
  writeEnvExample,
} from "./env-example.js";

describe(isPublicVar, () => {
  it("is the literal prefix, case-sensitive", () => {
    expect(isPublicVar("PUBLIC_API_URL")).toBeTruthy();
    expect(isPublicVar("public_api_url")).toBeFalsy();
  });
});

describe(servicesFor, () => {
  it("takes a per-key override before the default", () => {
    expect(
      servicesFor("PUBLIC_API_URL", {
        default: ["api"],
        PUBLIC_API_URL: ["web", "admin"],
      })
    ).toStrictEqual(["web", "admin"]);
  });

  it("takes the default for a key with no override", () => {
    expect(servicesFor("EMAIL_FROM", { default: ["api"] })).toStrictEqual([
      "api",
    ]);
  });

  it("drops a name that is not a service", () => {
    expect(servicesFor("A", { default: ["api", "nope"] })).toStrictEqual([
      "api",
    ]);
  });

  it("falls back to the PUBLIC_ prefix rule when nothing is declared", () => {
    expect(servicesFor("PUBLIC_API_URL")).toStrictEqual([
      "web",
      "admin",
      "app",
    ]);
    expect(servicesFor("EMAIL_FROM")).toStrictEqual(["api"]);
  });
});

describe(parseEnvExample, () => {
  const text = [
    "# banner",
    "# @services api web",
    "",
    "# what A is",
    "A=one",
    "",
    "# @services deploy",
    "B=",
  ].join("\n");

  it("reads each key's value, comment block and section", () => {
    const parsed = parseEnvExample(text);

    expect(parsed.A).toStrictEqual({
      value: "one",
      comment: ["# what A is"],
      services: ["api", "web"],
    });
    expect(parsed.B).toStrictEqual({
      value: "",
      comment: [],
      services: ["deploy"],
    });
  });

  it("ends a comment block at a blank line", () => {
    expect(
      parseEnvExample("# @services api\n# note\n\nA=1\n").A?.comment
    ).toStrictEqual([]);
  });
});

describe(renderEnvExample, () => {
  const base = {
    devVars: {},
    envVars: {},
    services: {},
    existing: {},
  };

  it("groups keys under one section line per distinct service set", () => {
    const out = renderEnvExample({
      ...base,
      envVars: { EMAIL_FROM: "Sender.", PUBLIC_API_URL: "Origin." },
      services: { EMAIL_FROM: ["api"], PUBLIC_API_URL: ["web", "admin"] },
    });

    expect(out).toContain("# @services api\n\n# Sender.\nEMAIL_FROM=");
    expect(out).toContain(
      "# @services web admin\n\n# Origin.\nPUBLIC_API_URL="
    );
  });

  it("adds a later module's services to the section a key already has", () => {
    // `saasaloy add admin`, then `saasaloy add waitlist` in a second run: the second plan
    // only knows waitlist's `web`, and admin still reads the key.
    const out = renderEnvExample({
      ...base,
      envVars: { PUBLIC_API_URL: "Origin." },
      services: { PUBLIC_API_URL: ["web"] },
      existing: {
        PUBLIC_API_URL: {
          value: "http://localhost:4000",
          comment: ["# Origin."],
          services: ["admin"],
        },
      },
    });

    expect(out).toContain(
      "# @services web admin\n\n# Origin.\nPUBLIC_API_URL=http://localhost:4000"
    );
  });

  it("prints the sections in a stable order", () => {
    const render = () =>
      renderEnvExample({
        ...base,
        envVars: { A: "a", B: "b" },
        services: { A: ["web"], B: ["api"] },
      });

    expect(render()).toBe(render());
  });

  it("lets a typed value win over the descriptor's devVar", () => {
    const out = renderEnvExample({
      ...base,
      devVars: { EMAIL_FROM: "dev@local" },
      envVars: { EMAIL_FROM: "Sender." },
      services: { EMAIL_FROM: ["api"] },
      existing: {
        EMAIL_FROM: { value: "me@x.com", comment: [], services: ["api"] },
      },
    });

    expect(out).toContain("EMAIL_FROM=me@x.com");
  });

  it("takes the devVar when the file has no value yet", () => {
    const out = renderEnvExample({
      ...base,
      devVars: { EMAIL_FROM: "dev@local" },
      envVars: { EMAIL_FROM: "Sender." },
      services: { EMAIL_FROM: ["api"] },
    });

    expect(out).toContain("EMAIL_FROM=dev@local");
  });

  it("keeps a key no installed module declares, with its own comment and section", () => {
    const out = renderEnvExample({
      ...base,
      existing: {
        PUBLIC_SITE_URL: {
          value: "http://localhost:3000",
          comment: ["# the base's own key"],
          services: ["web"],
        },
      },
    });

    expect(out).toContain(
      "# @services web\n\n# the base's own key\nPUBLIC_SITE_URL=http://localhost:3000"
    );
  });

  it("keeps the base's DEV_HOST under its file-less dev-ports section", () => {
    const text = [
      "# @services dev-ports",
      "",
      "# The machine name the browser uses.",
      "DEV_HOST=localhost",
      "",
    ].join("\n");
    const out = renderEnvExample({
      ...base,
      existing: parseEnvExample(text),
    });

    expect(out).toContain(
      "# @services dev-ports\n\n# The machine name the browser uses.\nDEV_HOST=localhost"
    );
  });

  it("says so when a key has no description and no kept comment", () => {
    const out = renderEnvExample({
      ...base,
      existing: { STRAY: { value: "x", comment: [], services: ["api"] } },
    });

    expect(out).toContain("# Declared outside saasaloy");
  });
});

describe(writeEnvExample, () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "saasaloy-example-"));
  });

  afterEach(async () => {
    await rm(root, { force: true, recursive: true });
  });

  const read = () => readFile(join(root, ...ENV_EXAMPLE.split("/")), "utf-8");

  it("writes the key list and returns its path", async () => {
    await expect(
      writeEnvExample({
        root,
        devVars: {},
        envVars: { EMAIL_FROM: "Sender." },
        services: { EMAIL_FROM: ["api"] },
      })
    ).resolves.toBe(ENV_EXAMPLE);
    await expect(read()).resolves.toContain("EMAIL_FROM=");
  });

  it("writes no file when there is nothing to declare", async () => {
    await expect(
      writeEnvExample({ root, devVars: {}, envVars: {}, services: {} })
    ).resolves.toBeUndefined();
  });

  it("returns undefined when the rendered content is unchanged", async () => {
    const args = {
      root,
      devVars: {},
      envVars: { EMAIL_FROM: "Sender." },
      services: { EMAIL_FROM: ["api"] as const satisfies string[] },
    };
    await writeEnvExample(args);

    await expect(writeEnvExample(args)).resolves.toBeUndefined();
  });

  it("never reverts a value someone typed", async () => {
    await mkdir(join(root, "packages", "env"), { recursive: true });
    await writeFile(
      join(root, ...ENV_EXAMPLE.split("/")),
      "# @services api\nEMAIL_FROM=me@x.com\n",
      "utf-8"
    );

    await writeEnvExample({
      root,
      devVars: { EMAIL_FROM: "dev@local" },
      envVars: { EMAIL_FROM: "Sender." },
      services: { EMAIL_FROM: ["api"] },
    });

    await expect(read()).resolves.toContain("EMAIL_FROM=me@x.com");
  });
});

describe("blank-on-purpose keys", () => {
  it("marks a key the declaring module calls optional", () => {
    const out = renderEnvExample({
      devVars: {},
      envVars: { CORS_ORIGINS: "Allowed origins." },
      services: { CORS_ORIGINS: ["api"] },
      existing: {},
      optional: ["CORS_ORIGINS"],
    });

    expect(out).toContain(
      `${BLANK_ON_PURPOSE}\n# Allowed origins.\nCORS_ORIGINS=`
    );
  });

  it("leaves a required key unmarked", () => {
    const out = renderEnvExample({
      devVars: {},
      envVars: { EMAIL_FROM: "Sender." },
      services: { EMAIL_FROM: ["api"] },
      existing: {},
      optional: [],
    });

    expect(out).not.toContain(BLANK_ON_PURPOSE);
  });

  // #249: `add kv` writes the marker, then `add kv-upstash` declares the key as required.
  it("drops the marker when a later run declares the key required", () => {
    const first = renderEnvExample({
      devVars: {},
      envVars: { KV_KEY_PREFIX: "Optional prefix." },
      services: { KV_KEY_PREFIX: ["api"] },
      existing: {},
      optional: ["KV_KEY_PREFIX"],
    });

    expect(first).toContain(BLANK_ON_PURPOSE);

    const out = renderEnvExample({
      devVars: {},
      envVars: { KV_KEY_PREFIX: "Required prefix." },
      services: { KV_KEY_PREFIX: ["api"] },
      existing: parseEnvExample(first),
      optional: [],
    });

    expect(out).not.toContain(BLANK_ON_PURPOSE);
    expect(out).toContain("# Required prefix.\nKV_KEY_PREFIX=");
  });
});

describe("generated keys", () => {
  const args = {
    devVars: {},
    envVars: { LINK_SECRET: "Signs links." },
    services: { LINK_SECRET: ["api"] },
  } satisfies Omit<Parameters<typeof renderEnvExample>[0], "existing">;

  it("writes the directive above the key and is stable on a second render", () => {
    const first = renderEnvExample({
      ...args,
      existing: {},
      generated: ["LINK_SECRET"],
    });

    expect(first).toContain(`${GENERATE_LOCAL}\n# Signs links.\nLINK_SECRET=`);
    expect(
      renderEnvExample({
        ...args,
        existing: parseEnvExample(first),
        generated: ["LINK_SECRET"],
      })
    ).toBe(first);
  });

  it("drops the directive when no module asks for it any more", () => {
    const first = renderEnvExample({
      ...args,
      envVars: { LINK_SECRET: "" },
      existing: {},
      generated: ["LINK_SECRET"],
    });
    const out = renderEnvExample({
      ...args,
      envVars: { LINK_SECRET: "" },
      existing: parseEnvExample(first),
    });

    expect(out).not.toContain(GENERATE_LOCAL);
  });
});

describe("required-when keys (#390)", () => {
  const args = {
    devVars: {},
    envVars: {
      EMAIL_FROM: "Sender.",
      PLUNK_API_KEY: "Plunk key.",
    },
    services: { EMAIL_FROM: ["api"], PLUNK_API_KEY: ["api"] },
    requiredWhen: {
      EMAIL_FROM: [{ isNot: "console", key: "EMAIL_PROVIDER" }],
      PLUNK_API_KEY: [{ is: "plunk", key: "EMAIL_PROVIDER" }],
    },
  } satisfies Omit<Parameters<typeof renderEnvExample>[0], "existing">;

  it("writes the directive as the first comment line above the key", () => {
    const out = renderEnvExample({ ...args, existing: {} });

    expect(out).toContain(
      `${REQUIRED_WHEN} EMAIL_PROVIDER=plunk\n# Plunk key.\nPLUNK_API_KEY=`
    );
    expect(out).toContain(
      `${REQUIRED_WHEN} EMAIL_PROVIDER!=console\n# Sender.\nEMAIL_FROM=`
    );
    expect(out).not.toContain(BLANK_ON_PURPOSE);
  });

  it("writes one line per condition", () => {
    const out = renderEnvExample({
      ...args,
      existing: {},
      requiredWhen: {
        PLUNK_API_KEY: [
          { is: "plunk", key: "EMAIL_PROVIDER" },
          { is: "plunk", key: "SMS_PROVIDER" },
        ],
      },
    });

    expect(out).toContain(
      `${REQUIRED_WHEN} EMAIL_PROVIDER=plunk\n${REQUIRED_WHEN} SMS_PROVIDER=plunk\n# Plunk key.\nPLUNK_API_KEY=`
    );
  });

  it("is stable on a second render", () => {
    const first = renderEnvExample({ ...args, existing: {} });
    const second = renderEnvExample({
      ...args,
      existing: parseEnvExample(first),
    });

    expect(second).toBe(first);
  });

  it("replaces an old directive on a declared key with no description", () => {
    const first = renderEnvExample({
      ...args,
      envVars: { PLUNK_API_KEY: "" },
      existing: {},
    });
    const second = renderEnvExample({
      ...args,
      envVars: { PLUNK_API_KEY: "" },
      existing: parseEnvExample(first),
    });

    expect(second).toBe(first);
    expect(second.split(REQUIRED_WHEN)).toHaveLength(2);
  });
});
