---
title: Toasts move to Sonner behind notify, and the shell toast is removed
when:
  installed:
    - shell
---

## What update does

- The update deletes `toast.tsx` in `packages/ui/src/components/shell/`, the Base UI toast with `toastManager`, `ToastProvider` and `AnchoredToastProvider`.
- The update removes the four `--animate-toast-*` animations and their keyframes (the bump on success and the shake on error) from `packages/ui/src/styles/shell.css`.
- The base update writes `packages/ui/src/lib/notify.ts`, the one toast API, and `packages/ui/src/styles/toast.css`, the toast's look: the tinted icon chip, the close button and the countdown line of an error toast.
- The `admin` and `app` updates mount `<Toaster position="bottom-right" />` from `@repo/ui/components/sonner` once in `src/routes/__root.tsx`, beside both the signed-in and the signed-out branch, and import `toast.css` in `admin.css` and `app.css` after `shell.css`. Every module screen that raised a toast calls `notify` now.

An error toast stays 8 seconds and has a close button. A success, info or warning toast stays 4 seconds. A `duration` you pass wins.

## What update merges

- `packages/ui/src/styles/shell.css`, if you edited it. Keep your edits and drop the toast animations.
- `apps/admin/src/routes/__root.tsx`, `apps/app/src/routes/__root.tsx`, `packages/ui/src/styles/admin.css` and `packages/ui/src/styles/app.css`, if you edited them. Keep your edits and take the `Toaster` and the `toast.css` import.
- Each module screen that raised a toast, if you edited it. Keep your edits and take the `notify` call.
- `toast.tsx` in `packages/ui/src/components/shell/`, if you edited it. The update keeps it in place, no longer tracked, and the report lists it under `## Kept, no longer tracked`.

## What you do

1. Run `pnpm typecheck`. It reports each file of your own that still imports the shell `toast` module from `@repo/ui/components/shell/`.
2. Change each call with this table, and import `notify` from `@repo/ui/lib/notify`:

| Before | After |
| --- | --- |
| `toastManager.add({ type: "success", title, description })` | `notify.success(title, { description })` |
| `toastManager.add({ type: "error", title, description })` | `notify.error(title, { description })` |
| `toastManager.add({ type: "info", title, description })` | `notify.info(title, { description })` |
| `toastManager.add({ type: "warning", title, description })` | `notify.warning(title, { description })` |
| `toastManager.add({ ..., timeout: 8000 })` | `notify.<type>(title, { duration: 8000 })` |
| `<ToastProvider>{children}</ToastProvider>` | `{children}` and one `<Toaster position="bottom-right" />` from `@repo/ui/components/sonner` |

3. A call whose `type` is a variable becomes an `if` that calls the matching method. `notify` has no `loading` type and no anchored toast.
4. If the report lists `toast.tsx` in `packages/ui/src/components/shell/` and nothing imports it any more, delete it.

Never import `sonner` in your own screens. Only `components/sonner.tsx` and `lib/notify.ts` load it, so a later swap of the toast library changes those two files only.

## Verify

```sh
grep -rn "shell/toast\|toastManager" apps packages
pnpm typecheck
```

The `grep` prints nothing. `pnpm typecheck` passes. Save your profile in the app: a toast with a green check chip shows at the bottom right. Make a save fail, for example with the api stopped: a toast with a red chip, a close button and a red line that empties over 8 seconds shows.
