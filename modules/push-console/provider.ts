// Test-only resolution shim. Not shipped: the descriptor's `files` list does not name it.
//
// `files/console.ts` lands at `packages/push/src/providers/console.ts`, where `../provider` is the
// capability's contract. In this repo `../provider` resolves here.
export * from "../push/files/src/provider";
