import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ciValues } from "./ci-prepare.ts";

const SERVER = "postgres://postgres:postgres@localhost:5432/postgres";

describe("ciValues", () => {
  it("fills a blank DATABASE_URL from the job and nothing else", () => {
    assert.equal(
      ciValues("# @services api\nDATABASE_URL=\nEMAIL_FROM=\nA=1\n", {
        DATABASE_URL: SERVER,
        EMAIL_FROM: "shell@example.test",
      }),
      `# @services api\nDATABASE_URL=${SERVER}\nEMAIL_FROM=\nA=1\n`
    );
  });

  it("writes a URL that holds a replacement pattern as it is", () => {
    const url = "postgres://postgres:a$&b@localhost:5432/postgres";
    assert.equal(
      ciValues("DATABASE_URL=\n", { DATABASE_URL: url }),
      `DATABASE_URL=${url}\n`
    );
  });

  it("keeps a value the example sets, and an example with no database", () => {
    const set = "DATABASE_URL=postgres://db/app\n";
    assert.equal(ciValues(set, { DATABASE_URL: SERVER }), set);
    assert.equal(ciValues("A=1\n", { DATABASE_URL: SERVER }), "A=1\n");
  });

  it("leaves the example alone when the job sets no DATABASE_URL", () => {
    assert.equal(ciValues("DATABASE_URL=\n", {}), "DATABASE_URL=\n");
  });
});
