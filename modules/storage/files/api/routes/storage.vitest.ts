import { signToken, storage } from "@repo/storage";
import type { StorageObjectBody, StorageProvider } from "@repo/storage";
import { env as workerEnv } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../index";

// The signed-token byte routes, over a provider this file registers, so the test needs no
// bucket and runs whichever `storage-*` module is installed. A token is the only
// credential here, so a request without one answers 403 and nothing answers 401.
//
// In the saasaloy repo this file is named `.vitest.ts`; the descriptor renames it.

const KEY = "t/default/uploads/route-test/notes.txt";

const env = {
  ...(workerEnv as object),
  STORAGE_PROVIDER: "route-test",
  STORAGE_URL_SECRET: "test-storage-secret-test-storage-32",
};

const objects = new Map<string, { bytes: ArrayBuffer; contentType?: string }>();

const provider: StorageProvider = {
  delete(_env, key) {
    objects.delete(key);
    return Promise.resolve();
  },
  get(_env, key) {
    const found = objects.get(key);
    if (!found) {
      return Promise.resolve(null);
    }
    const response = new Response(found.bytes);
    const object: StorageObjectBody = {
      arrayBuffer: () => response.arrayBuffer(),
      body: response.body as StorageObjectBody["body"],
      contentType: found.contentType,
      key,
      size: found.bytes.byteLength,
      text: () => response.text(),
    };
    return Promise.resolve(object);
  },
  head: () => Promise.resolve(null),
  list: () => Promise.resolve({ objects: [], truncated: false }),
  name: "route-test",
  async put(_env, key, body, options) {
    const bytes = await new Response(body as BodyInit).arrayBuffer();
    objects.set(key, { bytes, contentType: options?.contentType });
    return { key, size: bytes.byteLength };
  },
};

beforeAll(() => {
  storage.providers.push(provider);
});

afterAll(() => {
  storage.providers.splice(storage.providers.indexOf(provider), 1);
});

function token(method: "GET" | "PUT", maxBytes?: number): Promise<string> {
  return signToken(env, {
    exp: Math.floor(Date.now() / 1000) + 60,
    key: KEY,
    method,
    ...(maxBytes === undefined ? {} : { maxBytes }),
  });
}

function send(method: "GET" | "PUT", signed?: string, body?: string) {
  const query = signed === undefined ? "" : `?token=${signed}`;
  return app.request(
    `/storage/objects${query}`,
    { body, headers: { "content-type": "text/plain" }, method },
    env
  );
}

describe("PUT /storage/objects", () => {
  it("stores the bytes, which GET /storage/objects then serves", async () => {
    const put = await send("PUT", await token("PUT"), "hello world");

    expect(put.status).toBe(200);
    await expect(put.json()).resolves.toStrictEqual({ key: KEY, size: 11 });

    const get = await send("GET", await token("GET"));

    expect(get.status).toBe(200);
    expect(get.headers.get("content-type")).toBe("text/plain");
    await expect(get.text()).resolves.toBe("hello world");
  });

  it("refuses an empty body", async () => {
    const res = await send("PUT", await token("PUT"));

    expect(res.status).toBe(400);
  });

  it("refuses more bytes than the token allows, and stores none", async () => {
    objects.clear();
    const res = await app.request(
      `/storage/objects?token=${await token("PUT", 4)}`,
      { body: "hello", headers: { "content-length": "5" }, method: "PUT" },
      env
    );

    expect(res.status).toBe(413);
    expect(objects.size).toBe(0);
  });
});

describe("the token", () => {
  it.each(["GET", "PUT"] as const)(
    "is required, unaltered and signed for %s",
    async (method) => {
      const other = method === "GET" ? "PUT" : "GET";
      const signed = await token(method);
      const refused = [undefined, `${signed}x`, await token(other)];

      for (const candidate of refused) {
        const res = await send(
          method,
          candidate,
          method === "PUT" ? "x" : undefined
        );

        expect(res.status).toBe(403);
      }
    }
  );
});
