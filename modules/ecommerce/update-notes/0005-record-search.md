---
title: The admin palette searches products, orders and customers
---

This note needs `admin/0011-record-search`. Apply it first.

## What update does

Three routes on the shop's staff api, behind the shop gate. Each answers `{ results: [{ id, title, subtitle, to }] }`, takes `q` of 1 to 100 characters and `limit` up to 10 (5 by default), and matches `%`, `_` and `\` in `q` as themselves:

- `GET /admin/shop/products/search` finds a product by a part of its title or of a variant's SKU, with its status as the subtitle. A result opens `/shop/products/<id>`.
- `GET /admin/shop/orders/search` finds an order by its number (with or without the prefix or a `#`), contact name or contact phone. A result opens `/shop/orders/<id>`.
- `GET /admin/shop/customers/search` finds a customer by name, email or phone. A result opens `/shop/customers?q=<phone or email>`.

Three `admin.searchSources` rows: Customers, Orders and Products. New repository functions: `searchProducts`, `searchOrders` and `searchCustomers`.

## What update merges

- `apps/api/src/routes/admin-ecommerce.ts` and the three repository files under `packages/db/src/repositories/ecommerce/`, if you edited them. Keep your edits and add the new routes and functions.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
pnpm test
```

Type a part of an order's phone number in the admin palette. The order shows under "Orders".
