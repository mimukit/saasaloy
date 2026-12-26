import { pushDevices as pushDevicesTable } from "../../schema/push-devices";
import { defineSlice } from "../slice";

// Empty on purpose: a row needs a live session and a real phone's token, and a made-up token
// would make every seeded notification try a send that fails.

export const pushDevices = defineSlice(pushDevicesTable, {
  rows: {},
});
