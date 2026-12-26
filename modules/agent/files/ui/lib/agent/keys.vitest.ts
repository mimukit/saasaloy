// Tests for ./keys.ts.

import { describe, expect, it } from "vitest";

import {
  defaultScope,
  mcpAddressOf,
  scopeChips,
  serverName,
  setupText,
  toggleScope,
} from "./keys";

const VOCABULARY = {
  books: ["read", "write", "delete"],
  notes: ["read", "write", "delete", "send"],
  files: ["read"],
  audit: ["delete"],
};

describe(defaultScope, () => {
  it("turns read and write on and leaves delete and other words off", () => {
    expect(defaultScope(VOCABULARY)).toStrictEqual({
      books: ["read", "write"],
      notes: ["read", "write"],
      files: ["read"],
    });
  });

  it("is empty for an empty vocabulary", () => {
    expect(defaultScope({})).toStrictEqual({});
  });
});

describe(toggleScope, () => {
  it("adds an action in the vocabulary's order", () => {
    const scope = toggleScope(
      { books: ["read", "write"] },
      VOCABULARY,
      "books",
      "delete"
    );

    expect(scope).toStrictEqual({ books: ["read", "write", "delete"] });
    expect(
      toggleScope({ books: ["write"] }, VOCABULARY, "books", "read")
    ).toStrictEqual({ books: ["read", "write"] });
  });

  it("drops a resource left with no action", () => {
    expect(
      toggleScope({ files: ["read"] }, VOCABULARY, "files", "read")
    ).toStrictEqual({});
  });
});

describe(scopeChips, () => {
  it("shows the first two pairs and counts the rest", () => {
    expect(
      scopeChips({ books: ["read", "write"], notes: ["read", "write"] })
    ).toStrictEqual({ shown: ["books:read", "books:write"], rest: 2 });
  });

  it("answers nothing for a key with no scope", () => {
    expect(scopeChips(null)).toStrictEqual({ shown: [], rest: 0 });
  });
});

describe(serverName, () => {
  it("kebab-cases the app name", () => {
    expect(serverName("Acme Books!")).toBe("acme-books");
    expect(serverName("Café Ledger")).toBe("cafe-ledger");
  });

  it("keeps a word whole around an accented letter", () => {
    expect(serverName("Müller")).toBe("muller");
    expect(serverName("Résumé Builder")).toBe("resume-builder");
  });

  it("falls back to app for a name with no letter or digit", () => {
    expect(serverName("***")).toBe("app");
  });
});

describe(setupText, () => {
  const address = mcpAddressOf("https://api.acme.app/");

  it("builds the address from the api origin", () => {
    expect(address).toBe("https://api.acme.app/mcp");
  });

  it("gives Claude Code one command with the bearer header", () => {
    expect(setupText("claude-code", "acme", address)).toBe(
      'claude mcp add --transport http acme https://api.acme.app/mcp --header "Authorization: Bearer <your key>"'
    );
  });

  it("gives Cursor a parseable mcp.json entry", () => {
    const parsed = JSON.parse(setupText("cursor", "acme", address)) as {
      mcpServers: Record<
        string,
        { url: string; headers: Record<string, string> }
      >;
    };

    expect(parsed.mcpServers.acme?.url).toBe(address);
    expect(parsed.mcpServers.acme?.headers.Authorization).toBe(
      "Bearer <your key>"
    );
  });

  it("gives Codex a TOML table that reads the key from a variable", () => {
    const text = setupText("codex", "acme-books", address);

    expect(text).toMatch(/^\[mcp_servers\.acme-books\]$/m);
    expect(text).toMatch(/^bearer_token_env_var = "ACME_BOOKS_KEY"$/m);
  });

  it("gives Codex a valid shell variable when the name starts with a digit", () => {
    const text = setupText("codex", "3d-studio", address);

    expect(text).toMatch(/^bearer_token_env_var = "MCP_3D_STUDIO_KEY"$/m);
    expect(text).toMatch(/export MCP_3D_STUDIO_KEY=/);
  });
});
