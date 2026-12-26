// Tests for ./password.ts.
//
// The hash below is the one the auth module's seed users sign in with, so matching it
// proves this file derives keys the way Better Auth does.

import { describe, expect, it } from "vitest";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  hashPassword,
  passwordProblem,
  verifyPassword,
} from "./password";

const DEV_PASSWORD = "saasaloy-dev-password";
const DEV_PASSWORD_HASH =
  "e16c549d3561c681928e9d911d68d09b:8db6ed8e7e1349c09b704431774f5d545d607fdc8cbb619cabb89fe0f677a1dcdd033d943e01746f8a134d41b36db8660516db782fac24b486ef311faac2dd3b";

describe(verifyPassword, () => {
  it("accepts the seed password against the hash Better Auth signs in with", async () => {
    await expect(
      verifyPassword(DEV_PASSWORD_HASH, DEV_PASSWORD)
    ).resolves.toBeTruthy();
  });

  it("refuses a wrong password", async () => {
    await expect(
      verifyPassword(DEV_PASSWORD_HASH, "saasaloy-dev-passwore")
    ).resolves.toBeFalsy();
  });

  it("throws on something that is not a hash", async () => {
    await expect(verifyPassword("plain", DEV_PASSWORD)).rejects.toThrow(
      /Not a Better Auth password hash/
    );
  });
});

describe(hashPassword, () => {
  it("writes a 16-byte salt and a 64-byte key in hex, and verifies", async () => {
    const hash = await hashPassword("a long enough password");

    expect(hash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
    await expect(
      verifyPassword(hash, "a long enough password")
    ).resolves.toBeTruthy();
  });

  it("salts every hash", async () => {
    await expect(hashPassword("same password here")).resolves.not.toBe(
      await hashPassword("same password here")
    );
  });

  it("hashes the NFKC form, as Better Auth does", async () => {
    // U+FB01 (the "fi" ligature) folds to "fi" under NFKC.
    const hash = await hashPassword("proﬁle password");

    await expect(
      verifyPassword(hash, "profile password")
    ).resolves.toBeTruthy();
  });
});

describe(passwordProblem, () => {
  it("passes a password inside the limits", () => {
    expect(passwordProblem("x".repeat(MIN_PASSWORD_LENGTH))).toBeUndefined();
    expect(passwordProblem("x".repeat(MAX_PASSWORD_LENGTH))).toBeUndefined();
  });

  it("refuses a short, an overlong or a space-padded password", () => {
    expect(passwordProblem("x".repeat(MIN_PASSWORD_LENGTH - 1)) ?? "").toMatch(
      /at least 12/
    );
    expect(passwordProblem("x".repeat(MAX_PASSWORD_LENGTH + 1)) ?? "").toMatch(
      /at most/
    );
    expect(passwordProblem(" padded password ") ?? "").toMatch(/space/);
  });
});
