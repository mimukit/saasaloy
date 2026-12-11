import { mobileVersion } from "@repo/validators/mobile";
import { Hono } from "hono";
import { declare } from "../contract";
import { apiEnv } from "../env";

// Routes for the mobile app, mounted at `/mobile`. `GET /mobile/version` is public: the
// app asks before anyone signs in, so an old build learns it must update even on the
// sign-in screen.
export const mobile = new Hono<{ Bindings: Record<string, unknown> }>().get(
  "/version",
  declare({
    name: "mobile_version_read",
    description:
      "Returns the lowest native build number of the mobile app that the api still serves.",
    agent: {
      callable: false,
      reason: "The mobile app's own version check, not a product action.",
    },
    output: mobileVersion,
  }),
  // The env gate has already coerced the key to an integer; a preset key reads as
  // `unknown` on `apiEnv`'s type, so `Number` states the type without a cast.
  (c) => c.json({ minBuild: Number(apiEnv(c.env).MOBILE_MIN_BUILD) }, 200)
);
