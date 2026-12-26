import type { z } from "zod";

// Your project owns this file. `saasaloy add payment` wrote it once, and `saasaloy update`
// never changes it. Keep it: src/routes/payments.tsx imports it. If you delete it,
// `saasaloy update --restore <path>` writes it again.
//
// Put the search params your project adds to the Payments screen here, as a zod object
// shape. payments.tsx spreads this shape into its own `validateSearch` schema, so a key
// added here is typed on `Route.useSearch()` and on every `<Link to="/payments" search>`
// with no edit to payments.tsx, and that file keeps taking updates cleanly.
//
// payments.tsx already reads `payment`, the id of the payment whose panel is open.
//
// Give each key a fallback, such as `.optional().catch(undefined)`, so a malformed value
// in a pasted link drops the param instead of failing the screen. For example, a link
// that names a payment method, which your own code on the screen then reads:
//
//   import { z } from "zod";
//
//   export const paymentsSearchExtension = {
//     method: z
//       .string()
//       .regex(/^[\w-]{1,64}$/)
//       .optional()
//       .catch(undefined),
//   } satisfies z.ZodRawShape;
export const paymentsSearchExtension = {} satisfies z.ZodRawShape;
