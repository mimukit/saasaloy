// Test-only resolution shim, not in the descriptor's `files` list. `files/ses.ts` imports
// `../provider`, which in a project is the capability's contract; here it resolves to this file,
// which re-exports the real core so `files/ses.test.ts` runs against the shipped code.
export * from "../email/files/src/provider";
