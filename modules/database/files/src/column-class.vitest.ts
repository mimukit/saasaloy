// Tests for the column class checks. `defineColumnClasses` itself, which reads a real
// Drizzle table, is exercised on a generated project by `column-classes.test.ts`.

import { describe, expect, it } from "vitest";
import {
  brandColumnClasses,
  classificationProblems,
  collectColumnClasses,
  piiColumnNames,
  secretColumns,
  toSqlNames,
} from "./column-class-check";
import type { TableClasses } from "./column-class-check";

const users: TableClasses = {
  columns: { email: "pii", id: "plain", password_hash: "secret" },
  table: "users",
};
const sessions: TableClasses = {
  columns: { id: "plain", ip_address: "pii", token: "secret" },
  table: "sessions",
};

describe(classificationProblems, () => {
  const schema = [
    { columns: ["id", "email", "password_hash"], table: "users" },
    { columns: ["id", "token", "ip_address"], table: "sessions" },
  ];

  it("finds nothing when the classes match the schema", () => {
    expect(classificationProblems(schema, [users, sessions])).toStrictEqual([]);
  });

  it("reports a table with no classes", () => {
    expect(classificationProblems(schema, [users])).toStrictEqual([
      "sessions: table has no column classes",
    ]);
  });

  it("reports a column with no class", () => {
    const grown = [
      { columns: ["id", "email", "password_hash", "phone"], table: "users" },
      schema[1] ?? { columns: [], table: "" },
    ];

    expect(classificationProblems(grown, [users, sessions])).toStrictEqual([
      "users.phone: column has no class",
    ]);
  });

  it("reports a classified column the schema lacks", () => {
    const shrunk = [
      { columns: ["id", "email"], table: "users" },
      schema[1] ?? { columns: [], table: "" },
    ];

    expect(classificationProblems(shrunk, [users, sessions])).toStrictEqual([
      "users.password_hash: classified, but not in the schema",
    ]);
  });

  it("reports a classified table the schema lacks", () => {
    expect(
      classificationProblems(schema.slice(0, 1), [users, sessions])
    ).toStrictEqual(["sessions: classified, but not in the schema"]);
  });

  it("reports a table classified twice", () => {
    expect(
      classificationProblems(schema, [users, sessions, users])
    ).toStrictEqual(["users: classified in more than one file"]);
  });
});

describe(collectColumnClasses, () => {
  it("keeps only class exports, sorted by table", () => {
    const collected = collectColumnClasses({
      // Out of order on purpose: the result is sorted by table, not by file.
      "./column-classes/users.ts": {
        // Shaped like one, but not made by `defineColumnClasses`: left out.
        lookalike: { ...users, table: "aaa" },
        users: brandColumnClasses({ ...users }),
      },
      "./column-classes/sessions.ts": {
        note: "not a class export",
        sessions: brandColumnClasses({ ...sessions }),
      },
    });

    expect(collected.map((entry) => entry.table)).toStrictEqual([
      "sessions",
      "users",
    ]);
  });

  it("is empty for an empty folder", () => {
    expect(collectColumnClasses({})).toStrictEqual([]);
  });
});

describe(toSqlNames, () => {
  const columns = {
    emailVerified: { name: "email_verified" },
    id: { name: "id" },
  };

  it("rekeys each property key to its SQL column name", () => {
    expect(
      toSqlNames("users", columns, { emailVerified: "plain", id: "plain" })
    ).toStrictEqual({ email_verified: "plain", id: "plain" });
  });

  it("throws on a key the table lacks", () => {
    expect(() => toSqlNames("users", columns, { phone: "pii" })).toThrow(
      /users has no column with the key "phone"/
    );
  });
});

describe("piiColumnNames and secretColumns", () => {
  it("lists pii columns by SQL name", () => {
    expect([...piiColumnNames([users, sessions])].toSorted()).toStrictEqual([
      "email",
      "ip_address",
    ]);
  });

  it("lists secret columns as table.column, sorted", () => {
    expect(secretColumns([users, sessions])).toStrictEqual([
      "sessions.token",
      "users.password_hash",
    ]);
  });
});
