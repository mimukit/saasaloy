// Test-only resolution shim; see ../provider.ts for why it exists. `files/cloudflare.contract.vitest.ts`
// reads `../testing/contract` for the suite every `kv` provider passes.
export * from "../../kv/files/src/testing/contract";
