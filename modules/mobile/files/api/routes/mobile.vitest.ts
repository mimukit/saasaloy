import { env as workerEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import app from "../index";

// The mobile app's version check. The route is public and reads no input, so it has no
// 400, 401 or 403 case.
//
// In the saasaloy repo this file is named `.vitest.ts`; the descriptor renames it.

describe("GET /mobile/version", () => {
  it("answers the lowest build the api serves, with no session", async () => {
    const res = await app.request(
      "/mobile/version",
      {},
      { ...(workerEnv as object), MOBILE_MIN_BUILD: "42" }
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toStrictEqual({ minBuild: 42 });
  });
});
