// Tests for the bearer resolver's ban check. The instance, the database scope and the
// tenant rules are stand-ins, so only the resolver's own decisions run.

import { expect, test, vi } from "vitest";
import { auth } from "../auth";
import { apiKeyTenant } from "./api-key";

// `as never`: each factory answers the few names the resolver reads, not the whole module.
vi.mock(
  import("@repo/db/tenant"),
  () => ({ asTenantId: (value: string) => value }) as never
);
vi.mock(
  import("hono/http-exception"),
  () =>
    ({
      HTTPException: class extends Error {
        readonly status: number;
        constructor(status: number, options: { message: string }) {
          super(options.message);
          this.status = status;
        }
      },
    }) as never
);
vi.mock(
  import("../auth"),
  () => ({ auth: { $context: { internalAdapter: {} }, api: {} } }) as never
);
vi.mock(
  import("../db-provider"),
  () => ({ withAuthScope: (_c: unknown, run: () => unknown) => run() }) as never
);
vi.mock(
  import("../tenant-rules"),
  () =>
    ({
      ORGANIZATION_HEADER: "x-organization-id",
      headerDenial: () => ({
        message: "organization header forbidden",
        status: 403,
      }),
    }) as never
);

test("the bearer resolver checks the creator's current ban on every request", async () => {
  const c = {
    req: {
      raw: new Request("https://example.test/projects", {
        headers: { authorization: "Bearer sk_example" },
      }),
    },
  } as Parameters<ReturnType<typeof apiKeyTenant>["resolve"]>[0];
  const key = {
    id: "key",
    referenceId: "org",
    metadata: { saasaloyCreatorId: "creator" },
  };
  const creator = { banned: false, banExpires: null as Date | null };
  const fake = auth as unknown as {
    api: { verifyApiKey: () => Promise<unknown> };
    $context: {
      internalAdapter: { findUserById: (id: string) => Promise<unknown> };
    };
  };
  fake.api.verifyApiKey = async () => ({ valid: true, key });
  fake.$context.internalAdapter.findUserById = async (id) => {
    expect(id).toBe("creator");

    return creator;
  };

  const resolver = apiKeyTenant();

  await expect(resolver.resolve(c)).resolves.toHaveProperty(
    "organizationId",
    "org"
  );

  creator.banned = true;

  await expect(resolver.resolve(c)).rejects.toThrow(
    expect.objectContaining({
      status: 401,
      message: "invalid api key",
    })
  );

  creator.banExpires = new Date(0);

  await expect(resolver.resolve(c)).resolves.toHaveProperty(
    "organizationId",
    "org"
  );

  fake.api.verifyApiKey = async () => ({
    valid: true,
    key: { ...key, metadata: null },
  });
  fake.$context.internalAdapter.findUserById = async () => {
    throw new Error("A legacy key has no creator to look up");
  };

  await expect(resolver.resolve(c)).resolves.toHaveProperty(
    "organizationId",
    "org"
  );
});
