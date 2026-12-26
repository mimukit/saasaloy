import { describe, expect, it } from "vitest";

import { maskCodes } from "./mask-codes";

describe(maskCodes, () => {
  it("masks a six-digit code in a provider error", () => {
    expect(maskCodes('rejected "482913 is your Acme code"')).toBe(
      'rejected "•••••• is your Acme code"'
    );
  });

  it("keeps a phone number and a short error code", () => {
    expect(maskCodes("+8801700000001: account_error: -66")).toBe(
      "+8801700000001: account_error: -66"
    );
  });

  it("masks a four- and an eight-digit run, and leaves a nine-digit one", () => {
    expect(maskCodes("1234 12345678 123456789")).toBe(
      "•••• •••••••• 123456789"
    );
  });

  it("masks a code joined by a plus or an underscore", () => {
    expect(maskCodes("code+482913+is code_482913")).toBe(
      "code+••••••+is code_••••••"
    );
  });

  it("keeps a reference joined by hyphens", () => {
    expect(maskCodes("INV-2026-000001 and TKT-10003")).toBe(
      "INV-2026-000001 and TKT-10003"
    );
  });
});
