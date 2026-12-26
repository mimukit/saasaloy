// Holds the wiring the auth rules depend on: which instance gets which audience, guard and
// role list, and that every gate in `server.ts` and `user-caller.ts` asks the tested core.
//
// Repo-only, on `node:test` through `pnpm test:modules`. It matches source text, because
// those files import `better-auth` and `hono`, which this repo does not install. A project
// may edit them, so there the route tests check the behaviour instead.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const read = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf-8");

describe("server.ts wiring", () => {
  const source = read("server.ts");

  it("exports the helpers the api routes call", () => {
    for (const name of [
      "requireSession",
      "requireRole",
      "requireAdmin",
      "requireAdminApp",
      "requireSuperadmin",
      "getAdminSession",
    ]) {
      assert.match(
        source,
        new RegExp(`export async function ${name}\\(`),
        `server.ts must export ${name}`
      );
    }
  });

  it("keeps getSession exported, so a nullable read stays available", () => {
    assert.match(source, /export async function getSession\(/);
  });

  it("re-exports the role constants from the decision core rather than restating them", () => {
    assert.match(source, /export \{ ADMIN_ROLE \} from "\.\/authorize"/);
    assert.match(
      source,
      /export \{ ADMIN_ROLES, SUPERADMIN_ROLE \} from "\.\/authorize"/
    );
  });

  it("gives requireAdmin the any-of list and requireSuperadmin the exact role", () => {
    // The two helpers hold no condition, so the only thing that distinguishes them
    // is which demand they pass. Swapping these would make `requireSuperadmin` admit
    // an `admin`, and nothing else in this file would notice.
    assert.match(source, /return requireRole\(c, ADMIN_ROLES\);/);
    assert.match(source, /return requireRole\(c, SUPERADMIN_ROLE\);/);
  });

  it("routes every refusal through the tested core and one HTTPException", () => {
    // If a helper grows its own literal status or message, these go stale and the
    // tests above stop describing what the api actually answers.
    assert.match(source, /const \{ denial, session \} = decide\(/);
    assert.match(source, /[=] parseAudience\(/);
    assert.match(source, /new HTTPException\(denial\.status/);
  });

  it("reads every role gate from the admin session and demands the admin audience", () => {
    // `requireRole` is the primitive under `requireAdmin`, `requireAdminApp` and
    // `requireSuperadmin`. Reading `getSession` here would let the header pick the client
    // session for an admin gate.
    assert.match(
      source,
      /decide\(\s*await getAdminSession\(c\),\s*role,\s*ADMIN_AUDIENCE\s*\)/
    );
    assert.match(source, /adminAuth\.api\.getSession\(/);
  });

  it("reads requireSession from the audience the request names", () => {
    assert.match(
      source,
      /decide\(\s*await getSession\(c\),\s*undefined,\s*requestAudience\(c\)\s*\)/
    );
  });

  it("maps each audience to its own instance, with no branch", () => {
    assert.match(
      source,
      /const INSTANCES = \{ admin: adminAuth, client: auth \} as const;/
    );
    assert.match(source, /return INSTANCES\[requestAudience\(c\)\];/);
  });

  it("gives requireAdminApp the group list", () => {
    assert.match(source, /return requireRole\(c, ADMIN_APP_ROLES\);/);
  });

  it("holds no decision of its own, only `if (denial)`", () => {
    // The tests above only protect the gate while `decide` is the one thing deciding.
    // A hand-written condition here would run under no test at all, so every `if` in
    // this file must be the throw on a denial `decide` already returned.
    const conditions = source.match(/^\s*if \(.*$/gm) ?? [];
    assert.deepEqual(
      conditions.map((line) => line.trim()),
      ["if (denial) {", "if (denial) {", "if (denial) {"],
      "server.ts must branch on nothing but decide()'s answer"
    );
  });
});

describe("instance wiring", () => {
  const auth = read("auth.ts");

  it("names each instance's base path and cookie prefix from its audience", () => {
    assert.match(auth, /cookiePrefix: cookiePrefix\[group\],/);
    assert.match(auth, /const cookiePrefix = cookiePrefixes\(authEnv\);/);
    assert.match(
      auth,
      /export const auth = betterAuth\(\{\s*\.\.\.sharedOptions\(CLIENT_AUDIENCE\),\s*basePath: "\/auth",/
    );
    assert.match(
      auth,
      /export const adminAuth = betterAuth\(\{\s*\.\.\.sharedOptions\(ADMIN_AUDIENCE\),\s*basePath: "\/admin\/auth",/
    );
  });

  it("promotes no account on sign-up, the first one included", () => {
    // A first-user hook once wrote `superadmin` on an empty `users` table. Client
    // sign-up is open, so it gave the admin app to whoever signed up first. Every
    // sign-up now gets the `admin()` plugin's default role; the first superadmin comes
    // from the seed or `pnpm db:prod:superadmin`.
    assert.doesNotMatch(auth, /databaseHooks/);
    assert.doesNotMatch(auth, /noUsersYet/);
    assert.doesNotMatch(auth, /role: SUPERADMIN_ROLE/);
  });

  it("scopes each instance's session lookups to its own audience", () => {
    assert.match(auth, /database: scopeSessionsTo\(\s*drizzleAdapter\(/);
  });

  it("closes sign-up on the admin instance only", () => {
    assert.equal(auth.match(/disableSignUp: true/g)?.length, 1);
    assert.match(
      auth,
      /basePath: "\/admin\/auth",\s*emailAndPassword: \{\s*enabled: true,\s*disableSignUp: true,/
    );
  });

  it("gives each instance its audience plugin first, and its own guard", () => {
    assert.match(
      auth,
      /plugins: \[\s*audience\(CLIENT_AUDIENCE\),\s*siteRoles\(\),\s*clientAdminGuard\(\),\s*\.\.\.authPlugins,\s*\]/
    );
    assert.match(
      auth,
      /plugins: \[\s*audience\(ADMIN_AUDIENCE, \{ roles: ADMIN_APP_ROLES \}\),\s*siteRoles\(\),\s*rankGuard\(\),\s*\.\.\.adminAuthPlugins,\s*\]/
    );
  });

  it("builds the admin() plugin's roles from config's role strings", () => {
    assert.match(
      auth,
      /roles: siteRoleMap\(\{ admin: adminAc, user: defaultRoles\.user \}\)/
    );
    assert.doesNotMatch(auth, /\.\.\.defaultRoles/);
  });

  it("matches the guards on the /admin/ path prefix, not on a list", () => {
    for (const file of [
      "plugins/client-admin-guard.ts",
      "plugins/rank-guard.ts",
    ]) {
      assert.match(
        read(file),
        /matcher: \(context\) =>\s*context\.path\?\.startsWith\("\/admin\/"\) \?\? false/,
        file
      );
    }
  });

  it("scopes only lookups keyed on the session token, and the transaction adapter too", () => {
    const adapter = read("scoped-adapter.ts");
    assert.match(
      adapter,
      /model === "session" && \(where \?\? \[\]\)\.some\(\(w\) => w\.field === "token"\)/
    );
    assert.match(adapter, /\{ field: "audience", value: audience \}/);
    assert.match(
      adapter,
      /adapter\.transaction\(\(trx\) => callback\(scopeLookups\(trx, audience\)\)\)/
    );
  });
});

describe("the gate in ./user-caller.ts", () => {
  const source = read("user-caller.ts");

  it("ships a resolver table that holds only the generated rows", () => {
    assert.match(
      source,
      /export const userResolvers = defineUserResolvers\(\{\s*resolvers: \[\.\.\.userCallerResolvers\],\s*\}\);/
    );
  });

  it("throws what demandDenial hands back, after any resolver or the session", () => {
    assert.match(source, /demandDenial\(caller\.principal, demand\)/);
    assert.match(source, /: await sessionCaller\(c\)/);
  });

  it("lets a session decide before any resolver, so no session caller loses a route", () => {
    assert.match(source, /resolver && !\(await getSession\(c\)\)/);
  });
});
