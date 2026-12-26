---
title: A kv provider may declare its largest value
---

## What update does

- `packages/kv/src/provider.ts` gets an optional `maxValueBytes` on `KvProvider`, and states what `prefix` and `limit` mean in `list`.
- `packages/kv/src/define.ts` refuses a value over the selected provider's `maxValueBytes` with `too_large`, before any provider call. A provider without the field keeps the 25 MiB limit.
- `kv-upstash` declares 10 MiB, the request limit of the Upstash Free and Pay as you go plans. A larger value threw `too_large` after the request on those plans, and throws it before the request now.
- `kv-cloudflare` caps a `list` limit at 1000. Workers KV refused a larger one with an error.
- With testing on, the project gets `packages/kv/src/testing/contract.ts`, the cases every `kv` provider passes.

## What update merges

- `packages/kv/src/provider.ts`, `packages/kv/src/define.ts` and the files in `packages/kv/src/providers/`, if you edited them. Keep your edits and take the new field, the limit check and the cap.

## What you do

1. If you use `kv-upstash` on a plan with a max request size over 10 MB and store values over 10 MiB, register the provider yourself in `packages/kv/src/index.ts`, before the generated rows and not after them: `providers: [upstash({ maxValueBytes: 20 * 1024 * 1024 }), ...kvProviders]`. The first provider with a name wins.
2. If you wrote a provider, it compiles as it is. Add `maxValueBytes` when its store takes less than 25 MiB. With testing on, add a test file that calls `kvContract("mine", () => mine())`. The `saasaloy-kv` skill, "Writing a provider", shows it.

## Verify

```sh
pnpm typecheck
grep -c 'maxValueBytes' packages/kv/src/provider.ts
```

The typecheck passes, and the count is at least 1.
