import { describe, expect, it } from "vitest";

import {
  phoneResultOf,
  phoneResultText,
  retryAfterSeconds,
} from "./phone-results";

describe(phoneResultOf, () => {
  it("reads the api envelope's code ahead of the status", () => {
    expect(phoneResultOf({ error: { code: "no_account" }, status: 401 })).toBe(
      "no_account"
    );
    expect(phoneResultOf({ error: { code: "no_password" }, status: 401 })).toBe(
      "no_password"
    );
  });

  it("reads Better Auth's own code at the top of the body", () => {
    expect(phoneResultOf({ code: "BANNED_USER", status: 403 })).toBe("banned");
    expect(phoneResultOf({ code: "TOO_MANY_ATTEMPTS", status: 403 })).toBe(
      "too_many_tries"
    );
    expect(phoneResultOf({ code: "OTP_NOT_FOUND", status: 400 })).toBe(
      "code_expired"
    );
  });

  it("reads a 429 with no known code as rate limited", () => {
    expect(phoneResultOf({ status: 429 })).toBe("rate_limited");
  });

  it("reads an unknown answer as failed", () => {
    expect(phoneResultOf({ code: "SOMETHING", status: 500 })).toBe("failed");
    expect(phoneResultOf(null)).toBe("failed");
  });
});

describe(retryAfterSeconds, () => {
  it("reads whole seconds and nothing else", () => {
    expect(retryAfterSeconds("42")).toBe(42);
    expect(retryAfterSeconds(null)).toBeNull();
    expect(retryAfterSeconds("0")).toBeNull();
    expect(retryAfterSeconds("Wed, 21 Oct 2026 07:28:00 GMT")).toBeNull();
  });
});

describe(phoneResultText, () => {
  it("names the wait a 429 gave, in seconds or minutes", () => {
    expect(phoneResultText("rate_limited", 7)).toMatch(/in 7 seconds\./);
    expect(phoneResultText("rate_limited", 3600)).toMatch(/in 60 minutes\./);
    expect(phoneResultText("rate_limited", 61)).toMatch(/in 2 minutes\./);
  });

  it("asks for a minute when the wait could not be read", () => {
    expect(phoneResultText("rate_limited")).toMatch(/Wait a minute/);
  });
});
