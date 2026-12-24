import { describe, expect, it } from "vitest";
import {
  createSessionStore,
  holdsCookie,
  sessionKeys,
} from "./session-storage";
import type { SecureBackend } from "./session-storage";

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

describe(sessionKeys, () => {
  it("names the cookie and the cache under the prefix the auth client uses", () => {
    expect(sessionKeys("myapp")).toStrictEqual({
      cookie: "myapp_cookie",
      cache: "myapp_session_data",
    });
  });
});

describe(holdsCookie, () => {
  it("is false for nothing stored", () => {
    expect(holdsCookie(null)).toBeFalsy();
    expect(holdsCookie("")).toBeFalsy();
  });

  it("is false for the empty object a sign-out writes", () => {
    expect(holdsCookie("{}")).toBeFalsy();
  });

  it("is false for a value that is not JSON", () => {
    expect(holdsCookie("not json")).toBeFalsy();
  });

  it("is true for a stored cookie", () => {
    expect(holdsCookie(COOKIE)).toBeTruthy();
  });

  it("is true for a value split across keys", () => {
    expect(holdsCookie("ba-chunks:3")).toBeTruthy();
  });
});

describe(createSessionStore, () => {
  it("writes and reads through the backend", async () => {
    const backend = memoryBackend();
    const store = createSessionStore(backend, "myapp");
    await store.setItemAsync("myapp_cookie", COOKIE);

    await expect(store.getItemAsync("myapp_cookie")).resolves.toBe(COOKIE);
    expect(store.getItem("myapp_cookie")).toBe(COOKIE);
  });

  it("reports a session once the cookie is stored", async () => {
    const backend = memoryBackend();
    const store = createSessionStore(backend, "myapp");

    await expect(store.hasSession()).resolves.toBeFalsy();

    store.setItem("myapp_cookie", COOKIE);

    await expect(store.hasSession()).resolves.toBeTruthy();
  });

  it("reads only the cookie of its own prefix", async () => {
    const backend = memoryBackend();
    backend.values.set("other_cookie", COOKIE);
    const store = createSessionStore(backend, "myapp");

    await expect(store.hasSession()).resolves.toBeFalsy();
  });

  it("clears the cookie and the cached session", async () => {
    const backend = memoryBackend();
    const store = createSessionStore(backend, "myapp");
    await store.setItemAsync("myapp_cookie", COOKIE);
    await store.setItemAsync("myapp_session_data", '{"user":{"id":"u1"}}');
    await store.clear();

    await expect(store.hasSession()).resolves.toBeFalsy();
    expect(backend.values.get("myapp_cookie")).toBe("{}");
    expect(backend.values.get("myapp_session_data")).toBe("{}");
  });
});
