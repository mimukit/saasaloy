// Tests for ./query.ts.

import { describe, expect, it } from "vitest";
import {
  AUTH_TRACE,
  assertPrivateFile,
  assertReadonlyUrl,
  normalizeEmail,
  parseQueryArgs,
  readonlyEnvPath,
} from "./query";

const PREFIX = "acme_shop_dev";
const ROLE = "acme_shop_ro";
const PATH = "/home/ada/.config/acme_shop/prod-readonly.env";
const RO = "postgres://acme_shop_ro:pw@10.0.0.9:5432/acme_shop_production";
const DEV = "postgres://dev:pw@10.0.0.1:5432/acme_shop_dev";

function check(url?: string): ReturnType<typeof assertReadonlyUrl> {
  return assertReadonlyUrl({
    url,
    devPrefix: PREFIX,
    devUrl: DEV,
    role: ROLE,
    path: PATH,
  });
}

describe(readonlyEnvPath, () => {
  it("puts the file under ~/.config/<project>", () => {
    expect(readonlyEnvPath("/home/ada", PREFIX)).toBe(PATH);
  });
});

describe(parseQueryArgs, () => {
  it("reads the SQL and the default row cap", () => {
    expect(parseQueryArgs(["select 1"])).toStrictEqual({
      kind: "sql",
      sql: "select 1",
      maxRows: 200,
    });
  });

  it("leaves the SQL to stdin when no argument came", () => {
    expect(parseQueryArgs([])).toStrictEqual({ kind: "sql", maxRows: 200 });
    expect(parseQueryArgs(["--max-rows", "5"])).toStrictEqual({
      kind: "sql",
      maxRows: 5,
    });
  });

  it("skips the leading -- pnpm forwards", () => {
    expect(
      parseQueryArgs(["--", "select 1", "--max-rows", "10"])
    ).toStrictEqual({
      kind: "sql",
      sql: "select 1",
      maxRows: 10,
    });
  });

  it("takes --max-rows from 1 to 5000 only", () => {
    expect(parseQueryArgs(["x", "--max-rows", "1"]).maxRows).toBe(1);
    expect(parseQueryArgs(["x", "--max-rows", "5000"]).maxRows).toBe(5000);

    for (const bad of ["0", "5001", "2.5", "ten", "-1"]) {
      expect(() => parseQueryArgs(["x", "--max-rows", bad]), bad).toThrow(
        /--max-rows/
      );
    }

    expect(() => parseQueryArgs(["x", "--max-rows"])).toThrow(/needs a value/);
  });

  it("reads --auth-trace and lowers the email", () => {
    expect(parseQueryArgs(["--auth-trace", " Ada@Example.COM "])).toStrictEqual(
      {
        kind: "auth-trace",
        email: "ada@example.com",
        maxRows: 200,
      }
    );
  });

  it("refuses SQL beside --auth-trace, two SQL arguments, and unknown flags", () => {
    expect(() =>
      parseQueryArgs(["select 1", "--auth-trace", "a@b.co"])
    ).toThrow(/takes no SQL/);
    expect(() => parseQueryArgs(["select 1", "select 2"])).toThrow(
      /one quoted/
    );
    expect(() => parseQueryArgs(["--unmask"])).toThrow(/Unknown flag --unmask/);
  });
});

describe(normalizeEmail, () => {
  it("refuses a value with no @", () => {
    expect(() => normalizeEmail("ada")).toThrow(/not an email/);
  });
});

describe(assertPrivateFile, () => {
  it("passes mode 600 and 400", () => {
    expect(() => {
      assertPrivateFile(PATH, 0o600);
    }).not.toThrow();
    expect(() => {
      assertPrivateFile(PATH, 0o400);
    }).not.toThrow();
  });

  it("refuses a file the group or others can read", () => {
    expect(() => {
      assertPrivateFile(PATH, 0o644);
    }).toThrow(/mode 644.*chmod 600/);
    expect(() => {
      assertPrivateFile(PATH, 0o640);
    }).toThrow(/mode 640/);
    expect(() => {
      assertPrivateFile(PATH, 0o602);
    }).toThrow(/mode 602/);
  });
});

describe(assertReadonlyUrl, () => {
  it("passes the production database as the read-only role", () => {
    expect(check(RO)).toStrictEqual({
      url: RO,
      database: "acme_shop_production",
      host: "10.0.0.9:5432",
    });
  });

  it("refuses an empty or missing URL", () => {
    expect(() => check("")).toThrow(/has no PROD_READONLY_DATABASE_URL/);
    expect(() => check()).toThrow(/has no PROD_READONLY_DATABASE_URL/);
  });

  it("refuses another database", () => {
    expect(() =>
      check("postgres://acme_shop_ro:pw@10.0.0.9:5432/acme_shop_staging")
    ).toThrow(/names acme_shop_staging, not acme_shop_production/);
  });

  it("refuses the dev server", () => {
    expect(() =>
      check("postgres://acme_shop_ro:pw@10.0.0.1:5432/acme_shop_production")
    ).toThrow(/development server/);
  });

  it("refuses another user", () => {
    expect(() =>
      check("postgres://acme_shop:pw@10.0.0.9:5432/acme_shop_production")
    ).toThrow(/connects as acme_shop, not acme_shop_ro/);
  });

  it("never prints the URL or its password", () => {
    const secret =
      "postgres://acme_shop:s3cret@10.0.0.9:5432/acme_shop_production";

    expect(() => check(secret)).toThrow(
      expect.toSatisfy(
        (error: unknown) =>
          error instanceof Error &&
          !error.message.includes("s3cret") &&
          !error.message.includes(secret)
      )
    );
  });
});

describe("AUTH_TRACE queries", () => {
  const sql = AUTH_TRACE.map((query) => query.sql).join("\n");

  it("names no secret column and no verifications table", () => {
    for (const name of [
      "password",
      "token",
      "access_token",
      "refresh_token",
      "id_token",
      "verifications",
      "identifier",
    ]) {
      expect(sql, name).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
  });

  it("keys each query on the email as $1, and caps sessions at 20", () => {
    expect(
      AUTH_TRACE.every((query) => query.sql.includes("email = $1"))
    ).toBeTruthy();
    expect(AUTH_TRACE[2]?.sql ?? "").toMatch(/limit 20$/);
  });
});
