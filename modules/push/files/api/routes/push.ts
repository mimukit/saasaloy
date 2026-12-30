import { requireSession, withAuthScope } from "@repo/auth/server";
import { withDb } from "@repo/db/client";
import {
  registerPushDevice,
  releasePushDevice,
} from "@repo/db/repositories/push-devices";
import { createPush } from "@repo/push";
import { errorBody } from "@repo/validators/common";
import { pushDeviceInput, pushDeviceParam } from "@repo/validators/push";
import { Hono } from "hono";
import { declare, zValidator } from "../contract";
import type { AuthDbBindings } from "@repo/auth/server";

// The two routes the mobile app calls, mounted at `/push`: register this phone, and forget
// it. Every query is in `@repo/db/repositories/push-devices`.

const validateDevice = zValidator("json", pushDeviceInput, (result, c) => {
  if (!result.success) {
    return c.json(
      errorBody("invalid_input", "Pass an id, a device token and a platform."),
      400
    );
  }
});

const validateId = zValidator("param", pushDeviceParam, (result, c) => {
  if (!result.success) {
    return c.json(errorBody("invalid_input", "The id is not a UUID."), 400);
  }
});

export const push = new Hono<{ Bindings: AuthDbBindings }>()
  // The app calls it on each launch. A token that belongs to another user moves to the
  // caller, because the person who signed in last is the one who holds the phone.
  .post(
    "/devices",
    declare({
      name: "push_device_register",
      description: "Register the caller's phone for push notifications.",
      agent: {
        callable: false,
        reason:
          "The mobile app's own device registration, not a product action.",
      },
    }),
    validateDevice,
    (c) =>
      withAuthScope(c, async () => {
        const { session, user } = await requireSession(c);
        const { id, platform, token } = c.req.valid("json");
        const { provider } = createPush(c.env as Record<string, unknown>);
        const registered = await withDb(c, (db) =>
          registerPushDevice(db, {
            id,
            platform,
            provider,
            sessionId: session.id,
            token,
            userId: user.id,
          })
        );
        if (!registered) {
          return c.json(errorBody("unauthorized", "The session ended."), 401);
        }
        return c.json({ ok: true }, 200);
      })
  )
  // No session on purpose. The id is a random UUID that only the phone's app knows, and a
  // phone that signed out while offline comes back with no session to prove itself with. All
  // it can do is stop pushes to that phone. The answer never says whether the id existed.
  .delete(
    "/devices/:id",
    declare({
      name: "push_device_release",
      description: "Stop push notifications to one phone.",
      agent: {
        callable: false,
        reason:
          "The mobile app's own device registration, not a product action.",
      },
    }),
    validateId,
    async (c) => {
      const { id } = c.req.valid("param");
      await withDb(c, (db) => releasePushDevice(db, id));
      return c.json({ ok: true }, 200);
    }
  );
