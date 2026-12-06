// Test-only resolution shim, the same one `modules/sms-khudebarta` carries. Not shipped: the
// descriptor's `files` list names `files/whiteinfobd.ts` and `files/env.ts` only.
//
// `files/whiteinfobd.ts` lands at `packages/sms/src/providers/whiteinfobd.ts` in a generated
// project, where `../provider` is the capability's contract. In this repo `../provider`
// resolves here, so the test loads the real core from the sibling module.
export * from "../sms/files/src/provider";
