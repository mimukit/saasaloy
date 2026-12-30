import { defineColumnClasses } from "../column-class";
import { pushDevices as pushDevicesTable } from "../schema/push-devices";

// How the production read-only role reads `push_devices`. See `../column-class.ts`.

export const pushDevices = defineColumnClasses(pushDevicesTable, {
  createdAt: "plain",
  // Holding it is enough to remove the phone.
  id: "secret",
  platform: "plain",
  provider: "plain",
  sessionId: "plain",
  // Holding it is enough to push to the phone.
  token: "secret",
  updatedAt: "plain",
  userId: "plain",
});
