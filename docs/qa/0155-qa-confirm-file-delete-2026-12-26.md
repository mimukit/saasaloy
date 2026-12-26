# QA Plan: confirm before a file delete

_Generated 2026-12-26 · against `4e98d98a` (clean) · covers the Delete button of the admin Files screen, issue #454_

## Summary

- Delete on a file row opens an alert dialog that names the file.
- It works when only the dialog's Delete file button sends the request.

## Test cases

No manual case is left. Every acceptance criterion has a result that a script can assert.

## Automated verification (by AI agent)

### Browser checks

_Driven with headless Chromium (playwright-core 1.66.1) against a playground with `file-uploads`, `storage-memory` and `database-postgres`. The module files under test are the same as in `4e98d98a`. The run was before the rebase onto `main`, which changed no UI file. The script is not committed. Screenshots are local to the run and not committed._

- ✅ C1 · on the old code → one click sent 1 DELETE request and opened no dialog. This is the reproduction.
- ✅ C1 · Delete on a row → an `alertdialog` with the title "Delete check-…-invoice.txt?", 0 DELETE requests.
- ✅ C1 · a long name at 375 px → the dialog does not overflow (375/375).
- ✅ C2 · Cancel → the dialog closes, the row stays, 0 DELETE requests.
- ✅ C2 · Escape → the same, and the focus returns to the row's Delete button.
- ✅ C3 · Delete file → 1 DELETE request, the "File deleted" toast, the dialog closes, the row goes. After a reload the row is still gone and the other file stays.
- ✅ C4 · the API answer replaced with a 500 → the error toast "The file was not deleted", with the API's message. The dialog stays open, the button works again, and the row stays.
- ✅ C5 · the popup and footer are the shell alert-dialog parts that the member remove uses, with Cancel and Delete file.
- ✅ No page error in the whole run.

Screenshots: `delete-dialog-light-1440` · `delete-dialog-dark-1440` · `delete-dialog-light-375` · `delete-dialog-dark-375` · `delete-dialog-long-light-375` · `delete-failed-light-1440` · `delete-done-light-1440`

### Repo checks

- ✅ C6 · the parts of `pnpm gate` (`lint`, `typecheck`, `test`, `verify:content`, `verify:pins`, `docs:check`, `badges:check`) → exit 0 at `4e98d98a`.
- ✅ `pnpm scaffold:check` → the 15-module project passes. It does not install `file-uploads`.
- ❌ `pnpm scaffold:check --modules=file-uploads,storage-memory` → typecheck and lint pass, then 1 of 445 tests fails: "two organizations > lists, links and deletes only the active organization's objects" in `apps/api/src/routes/files.test.ts`. It fails the same way with the two UI files of `main` in place, so this change does not cause it. `pnpm build` in that project → exit 0.

## Not covered

- A real storage outage. The failed delete uses a replaced API answer.
