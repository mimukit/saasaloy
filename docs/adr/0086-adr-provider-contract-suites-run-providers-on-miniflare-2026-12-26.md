# 0086: Provider contract suites run providers on Miniflare

A capability with providers ships one contract suite, `packages/<cap>/src/testing/contract.ts`, and every provider passes it. `kv` was the first (issue [#172](https://github.com/mimukit/saasaloy/issues/172)). `email`, `sms`, `queue`, `storage`, `payment` and `logger` follow (issue [#245](https://github.com/mimukit/saasaloy/issues/245), plan 0080 Phase 8). A suite that stubs `fetch` in Node is not enough. Four email providers passed every such test while Workers refused `redirect: "error"`, and no email could leave (issue [#110](https://github.com/mimukit/saasaloy/issues/110)).

**1. The runtime is Miniflare, started through Wrangler's `createTestHarness`.** A provider that takes a binding runs its suite on a local one. A provider on HTTP runs its suite in Node, and then its own file runs in `workerd` for one accepted call and one redirect.

**2. The helper is a workspace of its own, `packages/workers-testing`, which `api` ships.** Every capability that needs it depends on `api`. It ships under `when: { testing: true }`, as each suite does, so a project with testing off gets no file and no dependency.

**3. A recorded reply is `{ status, body, headers }`, or the `Error` a binding throws.** It stands in the provider's test file next to the code it maps to. The harness passes each outbound request of the Worker to Node's `fetch`, so one stub answers in both runtimes and no request reaches a vendor.

**4. The real vendor is called only when its secret is in the shell.** `liveKeys` names the keys. `email` and `sms` also need a sender and a recipient, because the case sends a real message.

**5. Each shared case has a planted fault.** `scripts/contract-faults.test.ts` runs each suite on a wrong provider for each case and fails when the case passes.

Measured on 2026-12-26 with Node 24.24 on an 8-core box that other work shared:

| | Miniflare through `createTestHarness` | Miniflare 5 directly | `@cloudflare/vitest-pool-workers` 0.23.0 |
|---|---|---|---|
| Vitest | any version | any version | 4.1 only; the template pins 5.1.2 |
| New packages in a project | none, `apps/api` has `wrangler` | none | 298 MB with its own Vitest 4 |
| CPU for one file | 3.2 s | 1.2 s | 4.3 s for two small files |
| Public API | documented by Cloudflare | its constructor changed in version 5 | documented by Cloudflare |

## Status

accepted.

## Considered Options

- **The Workers Vitest pool.** Rejected. It accepts Vitest 4 only. It would also move every provider test into `workerd`, where a test cannot read a file or start a second process.
- **Miniflare without Wrangler.** Rejected. It is faster by two seconds a file, but a project gets a new Miniflare with a Wrangler minor version, and its options changed shape in the last major version. An owner's `pnpm test` would then fail for a reason that is not theirs.
- **Run the provider in Node and pass only its `fetch` call to `workerd`.** Rejected. It needs no bundler, but it checks the request options and not the code around them.
- **One copy of the helper in each capability.** Rejected. Six copies of the same 250 lines drift.

## Consequences

- **A wrong option for the Workers runtime fails in the pull request.** The first run found two providers, `payment-bkash` and `payment-sslcommerz`, that followed a redirect with the merchant's credentials, and one, `storage-cloudflare`, that read an R2 error code from a field the runtime does not set.
- **Miniflare is not the platform.** Its queue takes a message of any size, and its R2 answers `10001` for an unknown multipart upload on `complete`. Recorded failures cover what it does not refuse.
- **A provider's `make` function is copied into the Worker as text.** It may use its argument and nothing else from the test file.
