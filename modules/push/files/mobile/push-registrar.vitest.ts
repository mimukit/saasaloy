import { describe, expect, it, vi } from "vitest";
import { createPushRegistrar } from "./push-registrar";
import type { PushRegistration } from "./push-registrar";

// The phone's half of the privacy rules, against a fake api that keeps the rows as the real
// one does: one row for each token, which takes the id and the session of the last register.

function never(): Promise<string> {
  return Promise.withResolvers<string>().promise;
}

function phone() {
  const rows = new Map<string, { id: string; session: string }>();
  let stored: PushRegistration = { id: null, pending: [] };
  let ids = 0;
  const world = {
    created: 0,
    /** What the api's answer to a registration waits for, after it wrote the row. */
    gate: undefined as Promise<string> | undefined,
    online: true,
    rows,
    session: "ana-1",
    stored: () => stored,
    token: "token-1" as string | null,
  };
  const start = () =>
    createPushRegistrar({
      create: async (id, token) => {
        const { gate, session } = world;
        if (!world.online) {
          throw new Error("offline");
        }
        world.created += 1;
        for (const [other, row] of rows) {
          if (row.id === id && other !== token) {
            rows.delete(other);
          }
        }
        rows.set(token, { id, session });
        await gate;
      },
      getToken: () => Promise.resolve(world.token),
      load: () => Promise.resolve(stored),
      newId: () => {
        ids += 1;
        return `id-${ids}`;
      },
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
      requestTimeoutMs: 30,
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
    expect(world.stored()).toStrictEqual({ id: "id-1", pending: [] });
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

    expect(world.stored()).toStrictEqual({ id: null, pending: ["id-1"] });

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
    const registrar = createPushRegistrar({
      create: () => Promise.resolve(),
      getToken: () => Promise.resolve("token-1"),
      load: () => Promise.resolve({ id: "id-1", pending: [] }),
      newId: () => "id-2",
      releaseTimeoutMs: 20,
      remove: async () => {
        await never();
      },
      save: () => Promise.resolve(),
    });

    await expect(registrar.release()).resolves.toBeUndefined();
  });

  describe("when another holder of the session registers the phone", () => {
    it("saves the id before it hands it out, and keeps it on the next launch", async () => {
      const { start, world } = phone();
      const claim = await start().claim();

      expect(claim).toStrictEqual({ id: "id-1", token: "token-1" });
      expect(world.stored()).toStrictEqual({ id: "id-1", pending: [] });
      expect(world.created).toBe(0);
      await expect(start().claim()).resolves.toStrictEqual(claim);
    });

    it("deletes that row at sign-out, and names a new one for the next person", async () => {
      const { start, world } = phone();
      const registrar = start();
      const claim = await registrar.claim();
      world.rows.set("token-1", { id: claim?.id ?? "", session: "ana-1" });
      await registrar.release();

      expect(world.rows.size).toBe(0);
      await expect(registrar.claim()).resolves.toMatchObject({ id: "id-2" });
    });

    it("hands out nothing without a token", async () => {
      const { start, world } = phone();
      world.token = null;

      await expect(start().claim()).resolves.toBeNull();
      expect(world.stored().id).toBeNull();
    });

    it("hands out nothing when the person leaves while the phone asks", async () => {
      const token = Promise.withResolvers<string>();
      const save = vi.fn<() => Promise<void>>().mockResolvedValue();
      const registrar = createPushRegistrar({
        create: () => Promise.resolve(),
        getToken: () => token.promise,
        load: () => Promise.resolve({ id: null, pending: [] }),
        newId: () => "id-1",
        remove: () => Promise.resolve(),
        save,
      });
      const claim = registrar.claim();
      await registrar.release();
      token.resolve("token-1");

      await expect(claim).resolves.toBeNull();
      expect(save).not.toHaveBeenCalledWith(
        expect.objectContaining({ id: "id-1" })
      );
    });
  });

  // Review finding R1: the api wrote the row, its answer never came, and the network dropped
  // before the sign-out.
  describe("when the answer to a registration is lost", () => {
    async function lostAnswer() {
      const { start, world } = phone();
      const registrar = start();
      world.gate = never();
      void registrar.register();
      await vi.waitUntil(() => world.rows.size === 1);
      world.online = false;
      await registrar.release();
      world.online = true;
      world.gate = undefined;
      return { registrar, start, world };
    }

    it("gives the phone to the next user in the same run of the app", async () => {
      const { registrar, world } = await lostAnswer();
      world.session = "ben-1";
      await registrar.register();
      await registrar.flush();

      expect([...world.rows.values()].map((row) => row.session)).toStrictEqual([
        "ben-1",
      ]);
    });

    it("deletes the row on the next launch when nobody signs in", async () => {
      const { start, world } = await lostAnswer();
      await start().flush();

      expect(world.rows.size).toBe(0);
    });
  });

  it("stops a request that takes too long, so it cannot land later", async () => {
    let stopped = false;
    const registrar = createPushRegistrar({
      create: async (_id, _token, signal) => {
        signal.addEventListener("abort", () => {
          stopped = true;
        });
        await never();
      },
      getToken: () => Promise.resolve("token-1"),
      load: () => Promise.resolve({ id: null, pending: [] }),
      newId: () => "id-1",
      remove: () => Promise.resolve(),
      requestTimeoutMs: 20,
      save: () => Promise.resolve(),
    });
    await registrar.register();

    expect(stopped).toBeTruthy();
  });

  it("does not hold the next user while the permission question is open", async () => {
    const { world } = phone();
    const asked = ["open", "answered"];
    const created: string[] = [];
    const registrar = createPushRegistrar({
      create: (id) => {
        created.push(id);
        return Promise.resolve();
      },
      getToken: () =>
        asked.shift() === "open" ? never() : Promise.resolve("token-1"),
      load: () => Promise.resolve(world.stored()),
      newId: () => "id-1",
      releaseTimeoutMs: 20,
      remove: () => Promise.resolve(),
      save: () => Promise.resolve(),
    });
    void registrar.register();
    await registrar.release();
    await registrar.register();

    expect(created).toStrictEqual(["id-1"]);
  });
});
