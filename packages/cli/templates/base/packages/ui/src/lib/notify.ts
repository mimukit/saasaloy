// The one toast API. Call sites import `notify` and never `sonner`, so a later swap of the
// toast library changes this file and components/sonner.tsx only. A script test in the
// Saasaloy repo fails when any other shipped file imports `sonner`.
//
// The settings every project needs live here, not in components/sonner.tsx: a project owns
// its copy of that component once `saasaloy add` writes it, and an update never changes it
// again, while this file stays current. The look lives in ../styles/toast.css for the same
// reason.

import type { CSSProperties } from "react";
import { toast } from "sonner";

/** What a toast can say beyond its title, and how long it stays, in milliseconds. */
export interface NotifyOptions {
  description?: string;
  duration?: number;
}

// An error stays twice as long as Sonner's 4-second default and can be closed by hand,
// because the reader often needs the description to fix the cause.
const ERROR_DURATION_MS = 8000;

// toast.css draws the error countdown line over this many milliseconds, so the line
// empties when the toast closes, whatever the caller's duration.
type CountdownStyle = CSSProperties & Record<`--${string}`, string>;

function countdownStyle(duration: number): CountdownStyle {
  return { "--toast-duration": `${duration}ms` };
}

function success(title: string, options: NotifyOptions = {}): void {
  toast.success(title, {
    description: options.description,
    duration: options.duration,
  });
}

function info(title: string, options: NotifyOptions = {}): void {
  toast.info(title, {
    description: options.description,
    duration: options.duration,
  });
}

function warning(title: string, options: NotifyOptions = {}): void {
  toast.warning(title, {
    description: options.description,
    duration: options.duration,
  });
}

function error(title: string, options: NotifyOptions = {}): void {
  const duration = options.duration ?? ERROR_DURATION_MS;
  watchPageVisibility();
  toast.error(title, {
    closeButton: true,
    description: options.description,
    duration,
    style: countdownStyle(duration),
  });
}

/** Raise a toast. Each method takes the title and, optionally, a description and a duration. */
export const notify = { error, info, success, warning } as const;

// Sonner pauses its timer while the page is hidden, and a browser keeps a CSS animation
// running in a hidden tab, so the countdown line would empty before the toast closes.
// While the page is hidden, the root carries `data-toast-paused`, which pauses the line.
// Reading each error toast's computed style applies the pause at once: a hidden page does not
// render, and the change would otherwise wait for the page to show again.
let watchingVisibility = false;

function watchPageVisibility(): void {
  if (watchingVisibility || typeof document === "undefined") {
    return;
  }
  watchingVisibility = true;
  document.addEventListener("visibilitychange", () => {
    const root = document.documentElement;
    root.toggleAttribute("data-toast-paused", document.hidden);
    for (const toastElement of document.querySelectorAll(
      '[data-sonner-toast][data-type="error"]'
    )) {
      // Forces the style recalculation; the value itself is not needed.
      getComputedStyle(toastElement).getPropertyValue("animation-play-state");
    }
  });
}
