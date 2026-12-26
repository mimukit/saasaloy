import { describe, expect, it } from "vitest";
import { mergeEnvExample } from "./env-merge.js";
import { createTextMerger } from "./merge.js";

const BASE = `# The key list.

# ====
# The web app
# ====
# @services web

# The site.
PUBLIC_SITE_URL=http://localhost:3000

# The api.
PUBLIC_API_URL=http://localhost:4000

# @services deploy

# The token.
TOKEN=
`;

// What a first \`add\` renders: other sections, other order, no banner.
const THEIRS = `# The key list, generated.

# @services api

# The database.
DATABASE_URL=

# @services deploy

# The token.
TOKEN=

# @services web

# The api.
PUBLIC_API_URL=http://localhost:4000

# The site.
PUBLIC_SITE_URL=http://localhost:3000
`;

const merge = (
  mine: string,
  theirs = THEIRS,
  base: string | undefined = BASE
) =>
  mergeEnvExample(
    { base, mine, path: "packages/env/.env.example", theirs, version: "1.0.0" },
    createTextMerger()
  );

const APP_URL = "# The app.\nPUBLIC_APP_URL=http://localhost:3002\n";

describe(mergeEnvExample, () => {
  it("keeps an added key in its own section, at any place in it", async () => {
    for (const anchor of ["# The site.", "# The api.", "# @services deploy"]) {
      const out = await merge(BASE.replace(anchor, `${APP_URL}\n${anchor}`));

      expect(out).toStrictEqual({
        conflicts: 0,
        content: `${THEIRS}\n${APP_URL}`,
      });
    }
  });

  it("keeps it on the next add too", async () => {
    const first = await merge(
      BASE.replace("# The api.", `${APP_URL}\n# The api.`)
    );
    const next = THEIRS.replace(
      "# @services deploy",
      "# The sender.\nEMAIL_FROM=\n\n# @services deploy"
    );
    const second = await merge(first.content, next, THEIRS);

    expect(second).toStrictEqual({
      conflicts: 0,
      content: `${next}\n${APP_URL}`,
    });
  });

  it("keeps a typed value, and a typed value on a key the add declares", async () => {
    const out = await merge(
      BASE.replace("localhost:3000", "dev.test:3000").replace(
        "# @services deploy",
        "# @services api\n\nDATABASE_URL=postgres://mine\n\n# @services deploy"
      )
    );

    expect(out).toStrictEqual({
      conflicts: 0,
      content: THEIRS.replace("localhost:3000", "dev.test:3000").replace(
        "DATABASE_URL=",
        "DATABASE_URL=postgres://mine"
      ),
    });
  });

  it("writes the section again when the render has none for it", async () => {
    const out = await merge(`${BASE}\n# @services mobile\n\nMOBILE_KEY=1\n`);

    expect(out).toStrictEqual({
      conflicts: 0,
      content: `${THEIRS}\n# @services mobile\n\nMOBILE_KEY=1\n`,
    });
  });

  it("still conflicts on a comment both sides changed, and loses no added key", async () => {
    const out = await merge(
      BASE.replace("# The token.", "# Our token.").replace(
        "# The api.",
        `${APP_URL}\n# The api.`
      ),
      BASE.replace("# The token.", "# The deploy token.")
    );

    expect(out.conflicts).toBe(1);
    expect(out.content).toContain("# Our token.");
    expect(out.content).toContain("PUBLIC_APP_URL=http://localhost:3002");
  });

  it("leaves an added key on the project's side when the merge still conflicts", async () => {
    const out = await merge(
      BASE.replace("TOKEN=\n", `TOKEN=\n# OLD_TOKEN=abc\n\n${APP_URL}`),
      BASE.replace("TOKEN=\n", "TOKEN=\n\n# The sender.\nSENDER=\n")
    );
    const upstream = /^={7}$[\s\S]*?^>{7}/m.exec(out.content)?.[0];

    expect(out.conflicts).toBe(1);
    expect(out.content).toContain("PUBLIC_APP_URL=");
    expect(upstream).toBeDefined();
    expect(upstream).not.toContain("PUBLIC_APP_URL=");
  });

  it("still conflicts when upstream drops a key whose value the project typed", async () => {
    const out = await merge(
      BASE.replace("TOKEN=", "TOKEN=typed"),
      BASE.replace("# The token.\nTOKEN=\n", "")
    );

    expect(out.conflicts).toBe(1);
    expect(out.content).toContain("TOKEN=typed");
  });

  it("falls back to the text merge with no base", async () => {
    const out = await mergeEnvExample(
      { base: undefined, mine: "A=1\n", theirs: "A=2\n", version: "1.0.0" },
      createTextMerger()
    );

    expect(out.conflicts).toBe(1);
  });
});
