// Tests for ./readonly.ts.

import { describe, expect, it } from "vitest";
import {
  assertReadonlySession,
  buildGrantPlan,
  quoteIdent,
  readonlyRoleName,
} from "./readonly";
import type { ClassifiedTable, TableColumns } from "./readonly";

const CLASSES: ClassifiedTable[] = [
  {
    table: "users",
    columns: { id: "plain", email: "pii", name: "pii", created_at: "plain" },
  },
  {
    table: "accounts",
    columns: { id: "plain", user_id: "plain", password: "secret" },
  },
];

const LIVE: TableColumns[] = [
  { table: "users", columns: ["id", "email", "name", "created_at"] },
  { table: "accounts", columns: ["id", "user_id", "password"] },
];

function plan(
  over: Partial<Parameters<typeof buildGrantPlan>[0]> = {}
): ReturnType<typeof buildGrantPlan> {
  return buildGrantPlan({
    database: "acme_shop_production",
    role: "acme_shop_ro",
    live: LIVE,
    superuser: false,
    classes: CLASSES,
    ...over,
  });
}

describe(readonlyRoleName, () => {
  it("swaps the _dev suffix for _ro", () => {
    expect(readonlyRoleName("acme_shop_dev")).toBe("acme_shop_ro");
  });

  it("touches only a trailing _dev", () => {
    expect(readonlyRoleName("my_dev_tools_dev")).toBe("my_dev_tools_ro");
  });
});

describe(quoteIdent, () => {
  it("double-quotes a name and doubles an inner quote", () => {
    expect(quoteIdent("users")).toBe('"users"');
    expect(quoteIdent('a"b')).toBe('"a""b"');
  });
});

describe(buildGrantPlan, () => {
  it("creates the role with no password and sets its limits", () => {
    const { statements } = plan();

    expect(statements[0] ?? "").toMatch(/CREATE ROLE "acme_shop_ro" LOGIN;/);
    expect(statements[0] ?? "").toMatch(/rolname = 'acme_shop_ro'/);
    expect(statements.every((sql) => !/PASSWORD/i.test(sql))).toBeTruthy();
    expect(statements).toContain(
      'ALTER ROLE "acme_shop_ro" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2'
    );
    expect(statements).toContain(
      'ALTER ROLE "acme_shop_ro" SET default_transaction_read_only = on'
    );
    expect(statements).toContain(
      "ALTER ROLE \"acme_shop_ro\" SET statement_timeout = '15s'"
    );
    expect(statements).toContain(
      "ALTER ROLE \"acme_shop_ro\" SET idle_in_transaction_session_timeout = '30s'"
    );
    expect(statements).toContain(
      'GRANT CONNECT ON DATABASE "acme_shop_production" TO "acme_shop_ro"'
    );
    expect(statements).toContain(
      'GRANT USAGE ON SCHEMA public TO "acme_shop_ro"'
    );
  });

  it("sets log_statement only for a superuser", () => {
    const plain = plan();

    expect(plain.auditLog).toBeFalsy();
    expect(
      plain.statements.every((sql) => !sql.includes("log_statement"))
    ).toBeTruthy();

    const superuser = plan({ superuser: true });

    expect(superuser.auditLog).toBeTruthy();
    expect(superuser.statements).toContain(
      "ALTER ROLE \"acme_shop_ro\" SET log_statement = 'all'"
    );
  });

  it("revokes each table, then grants its pii and plain columns only", () => {
    const { statements, tables } = plan();

    expect(statements.slice(-4)).toStrictEqual([
      'REVOKE ALL ON TABLE public."accounts" FROM "acme_shop_ro"',
      'GRANT SELECT ("id", "user_id") ON TABLE public."accounts" TO "acme_shop_ro"',
      'REVOKE ALL ON TABLE public."users" FROM "acme_shop_ro"',
      'GRANT SELECT ("id", "email", "name", "created_at") ON TABLE public."users" TO "acme_shop_ro"',
    ]);
    expect(tables.find((entry) => entry.table === "accounts")).toStrictEqual({
      table: "accounts",
      granted: ["id", "user_id"],
      secret: ["password"],
      unclassified: [],
    });
  });

  it("never grants a whole table", () => {
    const { statements } = plan();

    expect(
      statements.every((sql) => !/GRANT SELECT ON|GRANT ALL/.test(sql))
    ).toBeTruthy();
    expect(
      statements.every((sql) => !sql.includes("DEFAULT PRIVILEGES"))
    ).toBeTruthy();
  });

  it("gives an unclassified live column nothing", () => {
    const { statements, tables } = plan({
      live: [{ table: "users", columns: ["id", "email", "phone"] }],
    });

    expect(statements).toContain(
      'GRANT SELECT ("id", "email") ON TABLE public."users" TO "acme_shop_ro"'
    );
    expect(tables[0]?.unclassified).toStrictEqual(["phone"]);
  });

  it("gives an unclassified live table a revoke and no grant", () => {
    const { statements, tables } = plan({
      live: [{ table: "new_things", columns: ["id", "secret_sauce"] }],
    });

    expect(statements).toContain(
      'REVOKE ALL ON TABLE public."new_things" FROM "acme_shop_ro"'
    );
    expect(
      statements.every((sql) => !sql.includes('"new_things" TO'))
    ).toBeTruthy();
    expect(tables[0]?.unclassified).toStrictEqual(["id", "secret_sauce"]);
  });

  it("skips a classified column the database does not have yet", () => {
    const { statements } = plan({
      live: [{ table: "users", columns: ["id", "email"] }],
    });

    expect(statements).toContain(
      'GRANT SELECT ("id", "email") ON TABLE public."users" TO "acme_shop_ro"'
    );
  });

  it("reads a class only from the table's own entry", () => {
    const { tables } = plan({
      live: [{ table: "accounts", columns: ["email", "toString"] }],
    });

    expect(tables[0]?.granted).toStrictEqual([]);
    expect(tables[0]?.unclassified).toStrictEqual(["email", "toString"]);
  });
});

describe(assertReadonlySession, () => {
  it("passes the read-only role with the read-only default", () => {
    expect(() => {
      assertReadonlySession(
        { currentUser: "acme_shop_ro", defaultReadOnly: "on" },
        "acme_shop_ro"
      );
    }).not.toThrow();
  });

  it("refuses another user", () => {
    expect(() => {
      assertReadonlySession(
        { currentUser: "acme_shop", defaultReadOnly: "on" },
        "acme_shop_ro"
      );
    }).toThrow(/Connected as acme_shop, not acme_shop_ro.*Nothing ran/);
  });

  it("refuses a session with the read-only default off", () => {
    expect(() => {
      assertReadonlySession(
        { currentUser: "acme_shop_ro", defaultReadOnly: "off" },
        "acme_shop_ro"
      );
    }).toThrow(/default_transaction_read_only is off.*readonly-grants/);
  });
});
