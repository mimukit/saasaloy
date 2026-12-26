import { z } from "zod";

// The request shapes of the `/push` routes. Isomorphic: the api validates with them, and the
// mobile app sends them through `hc<AppType>`.

/** Body of `POST /push/devices`. The token is the vendor's, so only its size is checked. */
export const pushDeviceInput = z.object({
  platform: z.enum(["android", "ios"]),
  token: z.string().trim().min(1).max(512),
});
export type PushDeviceInput = z.infer<typeof pushDeviceInput>;

/** Params of `DELETE /push/devices/:id`. */
export const pushDeviceParam = z.object({
  id: z.uuid(),
});
export type PushDeviceParam = z.infer<typeof pushDeviceParam>;
