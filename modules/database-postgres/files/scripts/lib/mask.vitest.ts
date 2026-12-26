// Tests for ./mask.ts.

import { describe, expect, it } from "vitest";
import { maskRow, maskValue, piiColumns } from "./mask";

describe(maskValue, () => {
  it("keeps only the domain of an email", () => {
    expect(maskValue("ada@example.com")).toBe("***@example.com");
  });

  it("keeps the first four and last four characters of a phone number", () => {
    expect(maskValue("+15551234567")).toBe("+155****4567");
    expect(maskValue("01729099118")).toBe("0172***9118");
  });

  it("gives any other string its length only", () => {
    expect(maskValue("Ada Lovelace")).toBe("[masked, 12 chars]");
    expect(maskValue("10.0.0.1")).toBe("[masked, 8 chars]");
  });

  it("masks a non-string whole", () => {
    expect(maskValue(42)).toBe("[masked]");
    expect(maskValue({ a: 1 })).toBe("[masked]");
    expect(maskValue(true)).toBe("[masked]");
  });

  it("keeps null", () => {
    expect(maskValue(null)).toBeNull();
  });
});

describe(maskRow, () => {
  it("masks the pii columns and leaves the rest", () => {
    expect(
      maskRow(
        { id: "u1", email: "ada@example.com", name: null },
        new Set(["email", "name"])
      )
    ).toStrictEqual({ id: "u1", email: "***@example.com", name: null });
  });
});

describe(piiColumns, () => {
  it("collects every column some table classes pii", () => {
    expect(
      piiColumns([
        { columns: { id: "plain", email: "pii" } },
        { columns: { ip_address: "pii", token: "secret" } },
      ])
    ).toStrictEqual(new Set(["email", "ip_address"]));
  });
});
