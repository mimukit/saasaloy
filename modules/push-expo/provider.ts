// Test-only resolution shim. Not shipped: the descriptor's `files` list does not name it.
//
// `files/expo.ts` lands at `packages/push/src/providers/expo.ts`, where `../provider` is the
// capability's contract. In this repo `../provider` resolves here.
export * from "../push/files/src/provider";
