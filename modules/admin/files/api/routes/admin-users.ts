import { declare, zValidator } from "../contract";
import {
  adminAuth,
  adminGate,
  requireAdmin,
  withAuthScope,
} from "@repo/auth/server";
import type { AuthDbBindings } from "@repo/auth/server";
import { config } from "@repo/config";
import { withDb } from "@repo/db/client";
import { searchUsers } from "@repo/db/repositories/record-search";
import { Hono } from "hono";
import { z } from "zod";
import { contactOf } from "../lib/contact";
import { authRefusal } from "../lib/members";
import { searchQuery } from "../lib/record-search";
import type { SearchResult } from "../lib/record-search";

// The worked example of the server half of the admin gate. `apps/admin`'s root route
// denies a non-admin in the browser, and its own comment says why that is not enough:
// the guard stops the SPA from asking, and the server still has to authorize every
// request. `requireAdmin` is the half that does.
//
// Route module contract: export a Hono sub-app under a NAMED export matching the file,
// built as ONE chained expression. Split it into separate `adminUsers.get(...)`
// statements and the exported type forgets the route, which empties it out of `AppType`.
// The name has to be an `export const`: the generated `routes.generated.ts` imports it by
// name, as `import { adminUsers } from "./routes/admin-users"`.
//
// This module's `api.routes` row mounts it at `/admin` on the exported chain, so
// `get("/users")` serves `GET /admin/users` and `hc<AppType>` types it. Paths here are
// relative to that mount.
//
// No CORS here, and no `onError`. `modules/api`'s spine applies the credentialed
// `CORS_ORIGINS` allowlist to `*` before this sub-app is mounted, and a sub-app that
// sets no `onError` inherits api's — which is what turns the `HTTPException` below into
// `{ "error": { "code": "forbidden", "message": "role required: admin" } }` with a 403.
// The query `GET /admin/users` takes. The users screen sends none and gets the first
// `config.admin.userListLimit` (100) in the plugin's order; the overview asks for `?limit=5&sortBy=createdAt&sortDirection=desc`
// and reads the five newest straight off the answer. `sortBy` is an allowlist on purpose:
// the plugin sorts by any column it is handed, and these two have an index or a reason.
const listQuery = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(config.admin.userListLimit)
    .default(config.admin.userListLimit),
  sortBy: z.enum(["createdAt", "name"]).optional(),
  sortDirection: z.enum(["asc", "desc"]).optional(),
});

/** The api's error envelope for a rejected input, so `hc` sees one 400 shape. */
function issueMessage(
  issues: readonly { path: PropertyKey[]; message: string }[]
) {
  const [issue] = issues;
  return issue
    ? `${issue.path.map(String).join(".") || "input"}: ${issue.message}`
    : "invalid input";
}

const validListQuery = zValidator("query", listQuery, (result, c) => {
  if (!result.success) {
    return c.json(
      {
        error: {
          code: "invalid_request",
          message: issueMessage(result.error.issues),
        },
      },
      400
    );
  }
});

const validSearchQuery = zValidator("query", searchQuery, (result, c) => {
  if (!result.success) {
    return c.json(
      {
        error: {
          code: "invalid_request",
          message: issueMessage(result.error.issues),
        },
      },
      400
    );
  }
});

export const adminUsers = new Hono<{ Bindings: AuthDbBindings }>()
  .get(
    "/users",
    declare({
      name: "admin_users_list",
      description: "List every user for the admin console.",
      agent: { callable: false, reason: "Admin routes are never callable." },
    }),
    // `adminGate` before the validator, so a signed-out caller with a bad query gets 401 and
    // never a 400 that names the field. The shipped admin-gate test checks the order.
    adminGate,
    validListQuery,
    // One scope around the whole handler, because both halves below reach the database and
    // `adminAuth` is a module-scope singleton whose client is not. `requireAdmin` would
    // enter its own scope if this did not, but `adminAuth.api.listUsers` has no such
    // wrapper and would throw under `database-postgres`. See packages/auth/src/db-scope.ts.
    (c) =>
      withAuthScope(c, async () => {
        // First line of the handler, before anything reads the database. It throws 401 when
        // no admin session is signed in and 403 when its role is not an admin role, so the
        // body below only ever runs for an admin.
        await requireAdmin(c);

        // better-auth's `admin()` plugin owns the query, on the admin instance: its `/admin/*`
        // endpoints answer only there, and the admin cookie is the one this request carries.
        // Going through `adminAuth.api` rather than Drizzle keeps the vendor package inside
        // `packages/auth` (ADR 0020) and keeps the shape in step with the plugin across a
        // bump. It re-checks the caller's role itself;
        // `requireAdmin` runs first so the refusal is api's envelope, not the plugin's.
        // `total` is the plugin's count of every account, whatever `limit` says.
        const { limit, sortBy, sortDirection } = c.req.valid("query");
        const { users, total } = await adminAuth.api.listUsers({
          headers: c.req.raw.headers,
          query: {
            limit,
            ...(sortBy === undefined
              ? {}
              : { sortBy, sortDirection: sortDirection ?? "asc" }),
          },
        });

        // Pass the status explicitly. `hc` keys the response type by status code, so an
        // omitted `200` leaves the caller with a looser type than the route actually has.
        return c.json({ users, total }, 200);
      })
  )

  // The command palette's Users source (`admin.searchSources`). One bounded `ilike` over
  // the name and the email through the repository, not the plugin's `listUsers`, whose
  // search takes one field and treats `%` and `_` as wildcards.
  .get(
    "/users/search",
    declare({
      name: "admin_users_search",
      description: "Find users by a part of the name or email.",
      agent: { callable: false, reason: "Admin routes are never callable." },
    }),
    adminGate,
    validSearchQuery,
    (c) =>
      withAuthScope(c, async () => {
        await requireAdmin(c);
        const { q, limit } = c.req.valid("query");
        const found = await withDb(c, (db) => searchUsers(db, q, limit));
        const results: SearchResult[] = found.map((user) => ({
          id: user.id,
          title: user.name || contactOf(user.email),
          subtitle: contactOf(user.email),
          to: `/users?user=${encodeURIComponent(user.id)}`,
        }));
        return c.json({ results }, 200);
      })
  )

  // One user by id, for a `?user=<id>` link to a user the first page of `GET /admin/users`
  // does not hold. Registered after `/users/search`, or `search` would match as an id.
  .get(
    "/users/:id",
    declare({
      name: "admin_users_get",
      description: "Read one user for the admin console.",
      agent: { callable: false, reason: "Admin routes are never callable." },
    }),
    adminGate,
    (c) =>
      withAuthScope(c, async () => {
        await requireAdmin(c);
        try {
          const user = await adminAuth.api.getUser({
            headers: c.req.raw.headers,
            query: { id: c.req.param("id") },
          });
          return c.json({ user }, 200);
        } catch (error) {
          if (authRefusal(error)?.status === 404) {
            return c.json(
              { error: { code: "not_found", message: "No such user." } },
              404
            );
          }
          throw error;
        }
      })
  );
