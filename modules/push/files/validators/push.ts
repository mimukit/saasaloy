import { z } from "zod";

// The request shapes of the `/push` routes. Isomorphic: the api validates with them, and the
// mobile app sends them through `hc<AppType>`.

/** Body of `POST /push/devices`. The phone makes the id. The token is the vendor's text. */
export const pushDeviceInput = z.object({
  id: z.uuid(),
  platform: z.enum(["android", "ios"]),
  token: z
    .string()
    .max(512)
    .regex(/^[\u0021-\u007E]+$/u),
});
export type PushDeviceInput = z.infer<typeof pushDeviceInput>;

/** Params of `DELETE /push/devices/:id`. */
export const pushDeviceParam = z.object({
  id: z.uuid(),
});
export type PushDeviceParam = z.infer<typeof pushDeviceParam>;
