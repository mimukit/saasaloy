// Test-only resolution shim, the same one `modules/sms-khudebarta` carries. Not shipped: the
// descriptor's `files` list never names this file.
//
// `files/reloop.ts` lands at `packages/email/src/providers/reloop.ts` in a generated project,
// where `../provider` is the capability's contract. In this repo the file sits one directory
// below `modules/email-reloop/`, so `../provider` resolves here instead. Re-exporting the real core
// from the sibling module lets `files/reloop.test.ts` load the provider in place, against the
// same code the project gets, with no copy and no fake.
export * from "../email/files/src/provider";
