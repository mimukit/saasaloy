import { afterEach, describe, expect, it, vi } from "vitest";

import { notify } from "./notify";

// Sonner's methods, replaced: each records what notify passes it and shows nothing. The
// mock names `sonner` by its specifier only, so the test also runs where the package is
// not installed: the Saasaloy repo runs this file from the template.
const sonner = vi.hoisted(() => ({
  error: vi.fn<(title: string, data?: object) => number>(() => 1),
  info: vi.fn<(title: string, data?: object) => number>(() => 1),
  success: vi.fn<(title: string, data?: object) => number>(() => 1),
  warning: vi.fn<(title: string, data?: object) => number>(() => 1),
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- the import form types the factory as Sonner's whole `toast`, which this four-method stub meets only through an unsafe cast.
vi.mock("sonner", () => ({ toast: sonner }));

describe("the toast api", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it.each(["success", "info", "warning"] as const)(
    "%s forwards the title, the description and the duration",
    (type) => {
      notify[type]("Profile saved", {
        description: "Your name is updated.",
        duration: 2000,
      });

      expect(sonner[type]).toHaveBeenCalledExactlyOnceWith("Profile saved", {
        description: "Your name is updated.",
        duration: 2000,
      });
    }
  );

  it.each(["success", "info", "warning"] as const)(
    "%s keeps Sonner's duration and has no close button",
    (type) => {
      notify[type]("Profile saved");

      expect(sonner[type]).toHaveBeenCalledExactlyOnceWith("Profile saved", {
        description: undefined,
        duration: undefined,
      });
    }
  );

  it("error stays 8 seconds with a close button", () => {
    notify.error("The member was not removed", {
      description: "The api answered 503.",
    });

    expect(sonner.error).toHaveBeenCalledExactlyOnceWith(
      "The member was not removed",
      {
        closeButton: true,
        description: "The api answered 503.",
        duration: 8000,
        style: { "--toast-duration": "8000ms" },
      }
    );
  });

  it("error takes the caller's duration, and the countdown line follows it", () => {
    notify.error("Payment failed", { duration: 3000 });

    expect(sonner.error).toHaveBeenCalledExactlyOnceWith("Payment failed", {
      closeButton: true,
      description: undefined,
      duration: 3000,
      style: { "--toast-duration": "3000ms" },
    });
  });
});
