import { z } from "zod";

// Shapes the mobile app and the api share, imported as `@repo/validators/mobile`.

/**
 * Body of `GET /mobile/version`: the lowest native build number the api still serves.
 * 0 means every build is supported.
 */
export const mobileVersion = z.object({
  minBuild: z.number().int().nonnegative(),
});
export type MobileVersion = z.infer<typeof mobileVersion>;
