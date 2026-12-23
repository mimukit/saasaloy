---
version: alpha
name: "Mobile"
description: "The mobile app's design system: the web app's tokens on native screens, with shadcn-named components from React Native Reusables and touch-sized controls."
omitted:
  - section: spacing
    reason: "Tailwind's default scale is used unchanged; the screen padding and the gap between blocks are the named steps, in Layout"
colors:
  background: "oklch(1 0 0)"
  foreground: "oklch(0.145 0 0)"
  card: "oklch(1 0 0)"
  card-foreground: "oklch(0.145 0 0)"
  primary: "oklch(0.205 0 0)"
  primary-foreground: "oklch(0.985 0 0)"
  secondary: "oklch(0.97 0 0)"
  secondary-foreground: "oklch(0.205 0 0)"
  muted: "oklch(0.97 0 0)"
  muted-foreground: "oklch(0.556 0 0)"
  accent: "oklch(0.97 0 0)"
  accent-foreground: "oklch(0.205 0 0)"
  destructive: "oklch(0.577 0.245 27.325)"
  border: "oklch(0.922 0 0)"
  input: "oklch(0.922 0 0)"
  dark-background: "oklch(0.145 0 0)"
  dark-foreground: "oklch(0.985 0 0)"
  dark-card: "oklch(0.205 0 0)"
  dark-card-foreground: "oklch(0.985 0 0)"
  dark-primary: "oklch(0.922 0 0)"
  dark-primary-foreground: "oklch(0.205 0 0)"
  dark-secondary: "oklch(0.269 0 0)"
  dark-secondary-foreground: "oklch(0.985 0 0)"
  dark-muted: "oklch(0.269 0 0)"
  dark-muted-foreground: "oklch(0.708 0 0)"
  dark-accent: "oklch(0.269 0 0)"
  dark-destructive: "oklch(0.704 0.191 22.216)"
  dark-border: "oklch(1 0 0 / 10%)"
  dark-input: "oklch(1 0 0 / 15%)"
typography:
  headline-lg:
    fontFamily: "system-ui"
    fontSize: 1.875rem
    fontWeight: 700
    lineHeight: 2.25rem
  headline-md:
    fontFamily: "system-ui"
    fontSize: 1.5rem
    fontWeight: 700
    lineHeight: 2rem
  title-md:
    fontFamily: "system-ui"
    fontSize: 1.125rem
    fontWeight: 600
    lineHeight: 1.75rem
  body-md:
    fontFamily: "system-ui"
    fontSize: 1rem
    fontWeight: 400
    lineHeight: 1.5rem
  body-sm:
    fontFamily: "system-ui"
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.25rem
  label-md:
    fontFamily: "system-ui"
    fontSize: 0.875rem
    fontWeight: 500
    lineHeight: 1.25rem
  label-sm:
    fontFamily: "system-ui"
    fontSize: 0.75rem
    fontWeight: 500
    lineHeight: 1rem
rounded:
  md: 0.5rem
  lg: 0.625rem
  xl: 0.875rem
  full: 9999px
components:
  screen:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    typography: "{typography.body-md}"
  screen-dark:
    backgroundColor: "{colors.dark-background}"
    textColor: "{colors.dark-foreground}"
  screen-title:
    textColor: "{colors.foreground}"
    typography: "{typography.headline-lg}"
  button-default:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    typography: "{typography.label-md}"
    rounded: "{rounded.lg}"
    height: 3rem
  button-default-dark:
    backgroundColor: "{colors.dark-primary}"
    textColor: "{colors.dark-primary-foreground}"
  button-secondary:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.secondary-foreground}"
    rounded: "{rounded.lg}"
  button-secondary-dark:
    backgroundColor: "{colors.dark-secondary}"
    textColor: "{colors.dark-secondary-foreground}"
  button-ghost-pressed:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-foreground}"
  button-destructive:
    textColor: "{colors.destructive}"
    rounded: "{rounded.lg}"
  button-destructive-dark:
    textColor: "{colors.dark-destructive}"
  input:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    typography: "{typography.body-md}"
    rounded: "{rounded.lg}"
    height: 3rem
  input-dark:
    backgroundColor: "{colors.dark-background}"
    textColor: "{colors.dark-foreground}"
  input-border:
    backgroundColor: "{colors.input}"
  input-border-dark:
    backgroundColor: "{colors.dark-input}"
  label:
    textColor: "{colors.foreground}"
    typography: "{typography.label-md}"
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.card-foreground}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.xl}"
  card-dark:
    backgroundColor: "{colors.dark-card}"
    textColor: "{colors.dark-card-foreground}"
  card-title:
    textColor: "{colors.card-foreground}"
    typography: "{typography.title-md}"
  skeleton:
    backgroundColor: "{colors.accent}"
    rounded: "{rounded.md}"
  skeleton-dark:
    backgroundColor: "{colors.dark-accent}"
  tab-label:
    textColor: "{colors.muted-foreground}"
    typography: "{typography.label-sm}"
  tab-label-active:
    textColor: "{colors.foreground}"
    typography: "{typography.label-sm}"
  avatar:
    backgroundColor: "{colors.muted}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.full}"
  avatar-dark:
    backgroundColor: "{colors.dark-muted}"
    textColor: "{colors.dark-foreground}"
  border:
    backgroundColor: "{colors.border}"
  border-dark:
    backgroundColor: "{colors.dark-border}"
  muted-text:
    textColor: "{colors.muted-foreground}"
  muted-text-dark:
    textColor: "{colors.dark-muted-foreground}"
---

# Mobile Design System

## Overview

The mobile app is the web app's design system on native screens. It uses the same tokens, the same component names and the same variant names, so a screen reads the same on a phone and in a browser. It differs from the web where a phone needs it: controls are taller for a finger, and the app follows the phone's light or dark setting.

## Apps

This file covers the Expo app in `apps/mobile`. Its token home is the web app's, `packages/ui/src/styles/brand.css`: `apps/mobile/global.css` imports it, and NativeWind compiles the Tailwind classes into native styles at bundle time. A change to `brand.css` reaches the web app and the mobile app together, and `apps/web/DESIGN.md` records the same values. Update both contracts after a token change. The mobile app does not use `globals.css`, `web.css` or any component in `packages/ui`, because those render HTML and React Native has no DOM.

## Colors

The roles and values are the web app's: white surfaces, near-black text and a dark neutral primary in light mode, reversed in dark mode. Muted neutrals separate supporting text. Destructive is the one chromatic token the screens use.

Use the semantic classes, such as `bg-primary`, `text-muted-foreground` and `border-border`. Never write a raw color: a hex value, an `oklch()` value, or a palette class such as `bg-blue-600` or `text-white`. A raw color does not follow the theme or dark mode. The one exception is the copied component set, whose shadows use `shadow-black/5`.

## Typography

The app uses the platform's system face, with no font file. Screen titles use `text-3xl font-bold`. The app name on the sign-in and sign-up screens uses `text-2xl font-bold`. Card titles use `text-lg font-semibold`. Body text uses `text-base`, supporting text uses `text-sm` in `muted-foreground`, and tab labels use `text-xs`. A `Text` from `@mobile/components/ui/text` takes `text-foreground text-base` by default, and its `variant` prop (`h1` to `h4`, `muted`, `small`, `large`, `lead`) names the other steps.

## Layout

Every screen renders inside `Screen` from `@mobile/components/screen`: a safe area at the top, a scroll view, `1.25rem` side padding (`px-5`), `2rem` above the first block (`pt-8`) and `1rem` between blocks (`gap-4`). A screen sets no padding of its own. The signed-in screens sit above a tab bar with an icon and a label per tab. Components use Tailwind's default spacing scale, which stays omitted from the token map.

## Elevation & Depth

Surfaces use borders and tonal contrast. Cards and outlined buttons carry the faint `shadow-sm shadow-black/5` the copied components ship. There is no other shadow, and no screen adds one.

## Shapes

The base radius is `0.625rem`, from `brand.css`. Buttons and inputs use `lg`. Cards and grouped rows use `xl`. Skeleton bars use `md`. The avatar is a circle.

## Components

The primitives live in `src/components/ui/`, copied from React Native Reusables and owned by the project. Their names, props and variants follow the shadcn components in `packages/ui`: `Button` (`default`, `secondary`, `outline`, `ghost`, `destructive`, `link`), `Card` with `CardHeader`, `CardTitle`, `CardDescription`, `CardContent` and `CardFooter`, `Input`, `Label`, `Skeleton` and `Text`. `src/components/ui/NOTICE.md` holds their license. The `destructive` button takes the web button's classes, a red tint with red text, so a destructive action looks the same in both apps.

The app's own components compose the primitives: `TextField` is a `Label` over an `Input`, `CardRow` is one label and value line in a card, `ErrorBanner` is a form-level error, `Icon` is a Feather glyph colored by a text class, and `UpdateRequired` is the screen an old build shows.

Buttons and inputs are `3rem` tall (`h-12`), above the web's `2rem`, because a finger needs a larger target than a pointer. Pass `size="lg"` and `className="h-12 rounded-lg sm:h-12"` on a full-width button, as the screens do. A label goes inside a `Button` as a `Text`, which takes the variant's text color from the button. A button that waits on a request is disabled, sets `aria-busy`, and shows an `ActivityIndicator` before its label.

A value that waits on a request shows a `Skeleton` at the size the value will take, never a blank gap.

Before you add a component, look for the shadcn component of the same name in `packages/ui/src/components/` and for the React Native Reusables version. Copy the Reusables version into `src/components/ui/`, keep its name and its variants, and change only the import paths.

## Do's and Don'ts

- Read this file and `packages/ui/src/styles/brand.css` before you write mobile UI.
- Use semantic token classes, never a raw color.
- Use the components in `src/components/ui/` and their shadcn names and variants. Do not write a second button or card.
- Keep touch targets at `3rem` or more.
- Do not add a color, radius, shadow or type size that the code does not define.
- Do not import from `@repo/ui`. Its components render HTML.

## Dark Mode

The app follows the phone's appearance setting. The root layout reads `useColorScheme()` and puts the `dark` class on the root view, which selects the dark token set from `brand.css`. There is no in-app toggle: the settings screen shows the system mode. Components use semantic tokens, so both modes stay in step.

_Seeded by the saasaloy mobile module · tokens sha256:df9bfcb154fa of packages/ui/src/styles/brand.css_
