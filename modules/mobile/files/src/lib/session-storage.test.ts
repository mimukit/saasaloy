// Tests for ./session-storage.ts. This file is NOT in the descriptor's `scaffolds[].files`
// list, so `add mobile` never copies it into a project. It runs on `node:test` with
// `pnpm test:modules`, and imports with the `.ts` extension for Node's type stripping.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createSessionStore,
  holdsCookie,
  sessionKeys,
} from "./session-storage.ts";
import type { SecureBackend } from "./session-storage.ts";

function memoryBackend(): SecureBackend & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    getItemAsync: async (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    setItemAsync: async (key, value) => {
      values.set(key, value);
    },
  };
}

const COOKIE = JSON.stringify({
  "client.session_token": { value: "abc", expires: null },
});

describe("sessionKeys", () => {
  it("names the cookie and the cache under the prefix the auth client uses", () => {
    assert.deepEqual(sessionKeys("myapp"), {
      cookie: "myapp_cookie",
      cache: "myapp_session_data",
    });
  });
});

describe("holdsCookie", () => {
  it("is false for nothing stored", () => {
    assert.equal(holdsCookie(null), false);
    assert.equal(holdsCookie(""), false);
  });

  it("is false for the empty object a sign-out writes", () => {
    assert.equal(holdsCookie("{}"), false);
  });

  it("is false for a value that is not JSON", () => {
    assert.equal(holdsCookie("not json"), false);
  });

  it("is true for a stored cookie", () => {
    assert.equal(holdsCookie(COOKIE), true);
  });

  it("is true for a value split across keys", () => {
    assert.equal(holdsCookie("ba-chunks:3"), true);
  });
});

describe("createSessionStore", () => {
  it("writes and reads through the backend", async () => {
    const backend = memoryBackend();
    const store = createSessionStore(backend, "myapp");
    await store.setItemAsync("myapp_cookie", COOKIE);
    assert.equal(await store.getItemAsync("myapp_cookie"), COOKIE);
    assert.equal(store.getItem("myapp_cookie"), COOKIE);
  });

  it("reports a session once the cookie is stored", async () => {
    const backend = memoryBackend();
    const store = createSessionStore(backend, "myapp");
    assert.equal(await store.hasSession(), false);
    store.setItem("myapp_cookie", COOKIE);
    assert.equal(await store.hasSession(), true);
  });

  it("reads only the cookie of its own prefix", async () => {
    const backend = memoryBackend();
    backend.values.set("other_cookie", COOKIE);
    const store = createSessionStore(backend, "myapp");
    assert.equal(await store.hasSession(), false);
  });

  it("clears the cookie and the cached session", async () => {
    const backend = memoryBackend();
    const store = createSessionStore(backend, "myapp");
    await store.setItemAsync("myapp_cookie", COOKIE);
    await store.setItemAsync("myapp_session_data", '{"user":{"id":"u1"}}');
    await store.clear();
    assert.equal(await store.hasSession(), false);
    assert.equal(backend.values.get("myapp_cookie"), "{}");
    assert.equal(backend.values.get("myapp_session_data"), "{}");
  });
});
