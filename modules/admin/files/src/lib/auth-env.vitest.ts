import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// CI has no `.env`, so a unit test that reaches the api client must be able to import it
// with `PUBLIC_API_URL` unset. The tests set the key themselves, so the result is the
// same on a machine that has a `.env`.

const fetchMock = vi.fn<typeof fetch>();

describe("the clients in src/lib", () => {
  beforeEach(() => {
    vi.resetModules();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => Response.json(null));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.doUnmock("@admin/env");
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("with PUBLIC_API_URL unset", () => {
    beforeEach(() => {
      vi.stubEnv("PUBLIC_API_URL", "");
    });

    it("imports the auth client and the api client", async () => {
      await expect(import("@admin/lib/auth")).resolves.toBeDefined();
      await expect(import("@admin/lib/api")).resolves.toBeDefined();
    });

    it("throws an error that names the key on every use, and sends no request", async () => {
      const { apiBaseUrl, loadSession } = await import("@admin/lib/auth");
      const { api } = await import("@admin/lib/api");

      expect(() => `${apiBaseUrl}/health`).toThrow(/PUBLIC_API_URL/);
      expect(() => new URL("/health", apiBaseUrl)).toThrow(/PUBLIC_API_URL/);
      expect(() => loadSession()).toThrow(/PUBLIC_API_URL/);
      expect(() => api.health.$get()).toThrow(/PUBLIC_API_URL/);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("with PUBLIC_API_URL set", () => {
    it("exports the origin as a string, and both clients call it", async () => {
      // A mock, not a stub: `src/env.ts` may require keys of your own that CI does not set.
      vi.doMock(import("@admin/env"), () => ({
        adminEnv: () => ({ PUBLIC_API_URL: "https://api.example.test" }),
      }));
      const { apiBaseUrl, loadSession } = await import("@admin/lib/auth");
      const { api } = await import("@admin/lib/api");

      expect(apiBaseUrl).toBe("https://api.example.test");

      await loadSession();
      await api.health.$get();
      const urls = fetchMock.mock.calls.map(([input]) =>
        input instanceof Request ? input.url : String(input)
      );

      expect(urls).toStrictEqual([
        "https://api.example.test/admin/auth/get-session",
        "https://api.example.test/health",
      ]);
    });
  });
});
