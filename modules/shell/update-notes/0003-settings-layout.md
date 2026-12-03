---
title: The shell gains a Settings frame, and the page path takes a first step of its own
when:
  installed:
    - shell
---

## What update does

The update writes `packages/ui/src/containers/shell/settings-layout.tsx`. `SettingsLayout` draws a column of settings pages beside the page, and below 768 px the same pages become a Select above it. The admin and app shells wrap a settings page in it; a page never imports it.

`ShellLayout` takes a new optional `root` prop, `{ label, to? }`. It replaces the area's label as the first step of the page path, so a settings page reads "Settings / Members". A caller that does not pass it renders as before.

## What update merges

- `packages/ui/src/containers/shell/shell-layout.tsx`, if you edited it. Keep your edits, add the `root` prop, and render `root.label` (through `link` when `root.to` is set) in place of `area.label` in the first `<li>` of the page path.

## What you do

Nothing.

## Verify

```sh
pnpm typecheck
```
