/**
 * The shipped tests that need a package this repo does not install (`hono`, `drizzle-orm`,
 * `better-auth`, `drizzle-kit`, `postgres`) or a database. They run in a generated project: the `scaffold`
 * job in `ci.yml` runs the MVP modules' on every push, and `modules.yml` runs every
 * module's on a schedule. `scripts/module-tests.test.ts` fails when a file here is shipped
 * by no descriptor, because then it runs nowhere.
 */
export const PROJECT_ONLY = [
  "*/files/api/routes/**",
  "admin/files/src/lib/auth-env.vitest.ts",
  "agent/files/api/agent/statements.vitest.ts",
  "api/files/src/contract.vitest.ts",
  "api/files/src/routes/**",
  "app/files/src/lib/auth-env.vitest.ts",
  "auth-phone/files/api/lib/auth-phone/send-login-code.vitest.ts",
  "database-postgres/files/scripts/lib/drift.vitest.ts",
  "database-postgres/files/scripts/lib/readonly.vitest.ts",
  "database-postgres/files/scripts/lib/superadmin.vitest.ts",
  "database/files/src/column-classes.vitest.ts",
  "database/files/src/seed/completeness.vitest.ts",
  "ecommerce/files/api/lib/ecommerce/{admin-data,cart,catalog,orders,stock}.vitest.ts",
  "notification/files/api/lib/{notify,push-channel}.vitest.ts",
  "payment/files/api/payment-store.vitest.ts",
  "push/files/api/lib/{push-delivery,send-push}.vitest.ts",
  "subscription/files/api/subscription-store.vitest.ts",
];
