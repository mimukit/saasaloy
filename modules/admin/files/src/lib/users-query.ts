import { queryOptions } from "@tanstack/react-query";

import { api } from "@admin/lib/api";

// The user list request. /users renders it as a table, with no query: the first 100
// accounts in the plugin's order.
//
// Every row here is real: `GET /admin/users` is served by apps/api/src/routes/admin-users.ts
// behind `adminGate`, and `hc<AppType>` types the answer. The api caps the answer at
// 100 users; `total` is its own count of every account.
export const usersQuery = queryOptions({
  queryKey: ["admin", "users"],
  queryFn: async () => {
    const res = await api.admin.users.$get({ query: {} });
    if (!res.ok) {
      throw new Error(`The api answered ${res.status}.`);
    }
    return res.json();
  },
});

/**
 * One user by id, for a `?user=<id>` link to a user the first page does not hold. A
 * `null` answer is an id the api does not know, so the screen shows no panel.
 */
export function userQuery(id: string) {
  return queryOptions({
    queryKey: ["admin", "users", "by-id", id],
    queryFn: async () => {
      const res = await api.admin.users[":id"].$get({ param: { id } });
      // Read before the narrowing: the typed statuses are 200 and 404, and a 401 or 403
      // still arrives at run time.
      const status: number = res.status;
      if (status === 404) {
        return null;
      }
      if (!res.ok) {
        throw new Error(`The api answered ${status}.`);
      }
      const { user } = await res.json();
      return user;
    },
  });
}

/**
 * One user row, taken from the query's own return type rather than redeclared. Writing
 * the fields out by hand would compile happily after the api dropped one of them; this
 * way a change in apps/api lands as a typecheck failure in the screens that read it.
 */
export type AdminUser = Awaited<
  ReturnType<NonNullable<(typeof usersQuery)["queryFn"]>>
>["users"][number];
