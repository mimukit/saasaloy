---
title: The signed-out screens get a plus-mark background pattern
when:
  installed:
    - shell
---

## What update does

- The update adds the `auth-pattern` utility to `packages/ui/src/styles/shell.css`. It draws small plus marks on a 40 px grid behind the page and fades them out toward the viewport edges. The marks take their colour from `--foreground`, so they follow the theme and dark mode.
- The `admin` update adds `auth-pattern` to the `<main>` of `apps/admin/src/routes/login.tsx`.
- The `app` update adds `auth-pattern` to the `<main>` of the signed-out branch in `apps/app/src/routes/__root.tsx`, so sign-in, sign-up and the phone screens all show it.

## What update merges

- `packages/ui/src/styles/shell.css`, if you edited it. Keep your edits and take the `auth-pattern` utility.
- `apps/admin/src/routes/login.tsx` and `apps/app/src/routes/__root.tsx`, if you edited them. Keep your edits and take the `auth-pattern` class.

## What you do

Nothing, unless you want a plain canvas. To turn the pattern off, set `--auth-pattern-color: transparent` in the `:root` of your app stylesheet, or remove the `auth-pattern` class from the `<main>`.

## Verify

```sh
grep -rn "auth-pattern" apps packages/ui/src/styles
```

The `grep` prints the utility in `shell.css` and the class in each signed-out `<main>`. Sign out and open the sign-in screen: small grey plus marks show behind the card and fade out toward the edges of the window.
