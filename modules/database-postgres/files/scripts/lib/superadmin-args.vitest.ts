// Tests for ./superadmin-args.ts.

import { describe, expect, it } from "vitest";
import { defaultName, parseSuperadminArgs } from "./superadmin-args";

describe(parseSuperadminArgs, () => {
  it("reads the email, trimmed and lowercased", () => {
    expect(parseSuperadminArgs(["--email", " Ada@Example.COM "])).toStrictEqual(
      {
        email: "ada@example.com",
        keepPassword: false,
      }
    );
  });

  it("reads --name and --keep-password, in any order", () => {
    expect(
      parseSuperadminArgs([
        "--keep-password",
        "--name",
        " Ada Lovelace ",
        "--email",
        "ada@example.com",
      ])
    ).toStrictEqual({
      email: "ada@example.com",
      name: "Ada Lovelace",
      keepPassword: true,
    });
  });

  it("skips the -- that pnpm forwards", () => {
    expect(
      parseSuperadminArgs(["--", "--email", "ada@example.com"]).email
    ).toBe("ada@example.com");
  });

  it("requires --email", () => {
    expect(() => parseSuperadminArgs([])).toThrow(/--email is required/);
    expect(() => parseSuperadminArgs(["--name", "Ada"])).toThrow(
      /--email is required/
    );
  });

  it("refuses a flag with no value", () => {
    expect(() => parseSuperadminArgs(["--email"])).toThrow(
      /--email needs a value/
    );
    expect(() => parseSuperadminArgs(["--email", "--keep-password"])).toThrow(
      /--email needs a value/
    );
  });

  it("refuses an unknown argument", () => {
    expect(() =>
      parseSuperadminArgs(["--email", "ada@example.com", "--force"])
    ).toThrow(/Unknown argument --force/);
  });

  it("refuses something that is not an address", () => {
    expect(() => parseSuperadminArgs(["--email", "ada"])).toThrow(
      /is not an email address/
    );
  });

  it("refuses a seed or placeholder address", () => {
    expect(() =>
      parseSuperadminArgs(["--email", "superadmin@example.test"])
    ).toThrow(/seed or placeholder/);
    expect(() => parseSuperadminArgs(["--email", "x@nowhere.invalid"])).toThrow(
      /seed or placeholder/
    );
  });
});

describe(defaultName, () => {
  it("is the email's local part", () => {
    expect(defaultName("ada@example.com")).toBe("ada");
  });
});
