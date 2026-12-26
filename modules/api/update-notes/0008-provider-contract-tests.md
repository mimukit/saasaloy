---
title: Provider contract suites, and a workspace that runs a provider in the Workers runtime
---

This note applies to a project with testing on. With testing off, `update` writes none of these files.

## What update does

- It creates `packages/workers-testing`, which starts the local Workers runtime from a test. `email`, `kv`, `payment`, `queue`, `sms` and `storage` get it as a development dependency.
- `email`, `sms`, `queue`, `storage`, `payment` and `logger` each get `src/testing/contract.ts`, the cases every provider of the capability passes. `kv` has one already.
- Each installed provider gets `src/providers/<name>.contract.test.ts`, which calls the suite.

## What update merges

The `package.json` of each capability workspace, if you edited its `devDependencies`. Keep your lines and take `@repo/workers-testing`.

## What you do

1. Run `pnpm install`, because `update` adds a workspace.
2. If you wrote a provider, add a test file that calls the suite. The capability's skill shows it under "Prove it with the contract suite".
3. If a case fails for your provider, read its name: it states the rule. A provider that sets `redirect: "error"` fails "sends", because Workers refuse that value. Use `redirect: "manual"` and refuse a 3xx.

## Verify

```sh
pnpm exec vitest run contract
```

Every file passes, with no network. A provider that calls its vendor over HTTP adds a few seconds, for the start of the runtime.
