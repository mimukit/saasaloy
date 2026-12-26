import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useSignOut } from "../../../../modules/admin/files/src/components/sign-out-button";
import { Route } from "../../../../modules/admin/files/src/routes/login";

// The two places where one account replaces another on a tab. Each must drop the query
// cache, or the next account reads the last one's rows inside their staleTime.

type SignIn = (values: {
  email: string;
  password: string;
}) => Promise<string | undefined>;

const calls = vi.hoisted(() => ({
  log: [] as string[],
  refused: false,
  signIn: undefined as unknown,
}));

vi.mock(import("@tanstack/react-query"), () => ({
  useQueryClient: () => ({ clear: () => calls.log.push("clear") }),
}));
vi.mock(import("@tanstack/react-router"), () => ({
  createFileRoute: () => (options: object) => ({
    options,
    useSearch: () => ({}),
  }),
  useRouter: () => ({
    getMatchedRoutes: () => [],
    invalidate: () => calls.log.push("invalidate"),
    navigate: () => calls.log.push("navigate"),
  }),
}));
vi.mock(import("@admin/lib/auth"), () => {
  const answer = () =>
    Promise.resolve({ error: calls.refused ? { message: "No." } : null });
  return {
    auth: { signIn: { email: answer }, signOut: answer },
    forgetSession: () => calls.log.push("forget"),
  };
});
vi.mock(import("@admin/lib/redirect"), () => ({
  resolveDestination: () => "/",
  toInternalPath: () => {},
}));
vi.mock(import("@repo/ui"), () => ({ siteName: "Test" }));
vi.mock(import("@repo/ui/content/admin-auth"), () => ({
  adminAuth: { errors: { banned: "Banned." } },
}));
vi.mock(import("@repo/ui/blocks/auth/sign-in"), () => ({
  SignInCard: ({ onSubmit }: { onSubmit: SignIn }) => {
    calls.signIn = onSubmit;
    return null;
  },
}));

async function signIn(): Promise<string | undefined> {
  const { component: Login } = (
    Route as unknown as { options: { component: () => React.ReactNode } }
  ).options;
  renderToStaticMarkup(<Login />);
  return (calls.signIn as SignIn)({ email: "a@b.test", password: "x" });
}

async function signOut(): Promise<boolean> {
  let run: (() => Promise<boolean>) | undefined;
  function Probe() {
    run = useSignOut().signOut;
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return run?.() ?? false;
}

describe("the admin query cache", () => {
  beforeEach(() => {
    calls.log = [];
    calls.refused = false;
  });

  it("is cleared on sign-in, before a route loads for the new account", async () => {
    await signIn();

    expect(calls.log).toStrictEqual([
      "forget",
      "clear",
      "invalidate",
      "navigate",
    ]);
  });

  it("is cleared on sign-out, after the shell is gone", async () => {
    await expect(signOut()).resolves.toBeTruthy();

    expect(calls.log).toStrictEqual([
      "forget",
      "invalidate",
      "navigate",
      "clear",
    ]);
  });

  it("stays when the api refuses the sign-in or the sign-out", async () => {
    calls.refused = true;

    await expect(signIn()).resolves.toBe("No.");
    await expect(signOut()).resolves.toBeFalsy();

    expect(calls.log).toStrictEqual([]);
  });
});
