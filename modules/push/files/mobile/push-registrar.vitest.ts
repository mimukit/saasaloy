import { describe, expect, it, vi } from "vitest";
import { createPushRegistrar } from "./push-registrar";
import type { PushRegistration } from "./push-registrar";

// The phone's half of the privacy rules, against a fake api that keeps the rows as the real
// one does: one row for each token, and a new id for each new session.

interface Row {
  id: string;
  session: string;
}

function phone() {
  const rows = new Map<string, Row>();
  let stored: PushRegistration = { id: null, pending: [] };
  const world = {
    created: 0,
    online: true,
    rows,
    session: "ana-1",
    stored: () => stored,
    token: "token-1" as string | null,
    /** Set it to hold the next registration open until it resolves. */
    gate: undefined as Promise<string> | undefined,
  };
  const start = () =>
    createPushRegistrar({
      create: async (token) => {
        const { gate, session } = world;
        if (!world.online) {
          throw new Error("offline");
        }
        world.created += 1;
        const kept = rows.get(token);
        const row =
          kept?.session === session
            ? kept
            : { id: `row-${world.created}`, session };
        rows.set(token, row);
        await gate;
        return row.id;
      },
      getToken: () => Promise.resolve(world.token),
      load: () => Promise.resolve(stored),
      releaseTimeoutMs: 20,
      remove: (id) => {
        if (!world.online) {
          return Promise.reject(new Error("offline"));
        }
        for (const [token, row] of rows) {
          if (row.id === id) {
            rows.delete(token);
          }
        }
        return Promise.resolve();
      },
      save: (state) => {
        stored = state;
        return Promise.resolve();
      },
    });
  return { start, world };
}

describe(createPushRegistrar, () => {
  it("registers on each launch and keeps one row", async () => {
    const { start, world } = phone();
    await start().register();
    await start().register();

    expect(world.created).toBe(2);
    expect(world.rows.size).toBe(1);
    expect(world.stored()).toStrictEqual({ id: "row-1", pending: [] });
  });

  it("deletes the row at sign-out", async () => {
    const { start, world } = phone();
    const registrar = start();
    await registrar.register();
    await registrar.release();

    expect(world.rows.size).toBe(0);
    expect(world.stored()).toStrictEqual({ id: null, pending: [] });
  });

  it("finishes an offline sign-out on the next launch", async () => {
    const { start, world } = phone();
    const registrar = start();
    await registrar.register();
    world.online = false;
    await registrar.release();

    expect(world.stored()).toStrictEqual({ id: null, pending: ["row-1"] });

    world.online = true;
    await start().flush();

    expect(world.rows.size).toBe(0);
    expect(world.stored().pending).toStrictEqual([]);
  });

  it("keeps the next user's row when an old delete runs late", async () => {
    const { start, world } = phone();
    const registrar = start();
    await registrar.register();
    world.online = false;
    await registrar.release();
    world.online = true;
    world.session = "ben-1";
    await registrar.register();
    await registrar.flush();

    expect(world.rows.get("token-1")?.session).toBe("ben-1");
    expect(world.stored().pending).toStrictEqual([]);
  });

  it("keeps the row when the same person signs in again", async () => {
    const { start, world } = phone();
    const registrar = start();
    await registrar.register();
    world.online = false;
    await registrar.release();
    world.online = true;
    world.session = "ana-2";
    await registrar.register();
    await start().flush();

    expect(world.rows.get("token-1")?.session).toBe("ana-2");
  });

  it("deletes a registration that lands after the sign-out", async () => {
    const { start, world } = phone();
    const registrar = start();
    const { promise, resolve: open } = Promise.withResolvers<string>();
    world.gate = promise;
    const registering = registrar.register();
    // Wait until the api has the row and only its answer is on the way.
    await vi.waitUntil(() => world.rows.size === 1);
    await registrar.release();
    open("answered");
    await registering;

    expect(world.rows.size).toBe(0);
    expect(world.stored()).toStrictEqual({ id: null, pending: [] });
  });

  it("registers nothing when the person refused", async () => {
    const { start, world } = phone();
    world.token = null;
    await start().register();

    expect(world.created).toBe(0);
  });

  it("deletes the row of an old token", async () => {
    const { start, world } = phone();
    const registrar = start();
    await registrar.register();
    world.token = "token-2";
    await registrar.register();
    await registrar.flush();

    expect([...world.rows.keys()]).toStrictEqual(["token-2"]);
  });

  it("answers a sign-out in time when the api hangs", async () => {
    const hanging = createPushRegistrar({
      create: () => Promise.resolve("row-1"),
      getToken: () => Promise.resolve("token-1"),
      load: () => Promise.resolve({ id: "row-1", pending: [] }),
      releaseTimeoutMs: 20,
      remove: async () => {
        await Promise.withResolvers<string>().promise;
      },
      save: () => Promise.resolve(),
    });

    await expect(hanging.release()).resolves.toBeUndefined();
  });
});
