import { afterEach, describe, expect, it, vi } from "vitest";
import type { LogEvent, LoggerEnv, LogLevel, LogProvider } from "../provider";

// The cases every `logger` provider passes, written once. Call it from a test file beside
// your provider, such as `src/providers/mine.contract.test.ts`:
//
// ```ts
// import { loggerContract } from "../testing/contract";
// import { mine } from "./mine";
//
// const lines: unknown[] = [];
// loggerContract("mine", () => mine({ sink: lines }), { written: () => lines });
// ```
//
// The cases call `write` directly. The core catches what a provider throws, so a case behind
// the core would pass for a provider that writes nothing.
//
// This file ships only while the project's testing mode is on. Import it from test files.

export interface LoggerContractOptions {
  /** The env the provider reads. */
  env?: () => LoggerEnv;
  /**
   * Every record the provider has written so far, in order. Without it the suite reads what
   * the provider gave to `console`.
   */
  written?: () => unknown[];
}

const LEVELS: LogLevel[] = ["trace", "debug", "info", "warn", "error", "fatal"];

const CONSOLE = ["debug", "error", "info", "log", "trace", "warn"] as const;

function event(level: LogLevel): LogEvent {
  return {
    err: { message: "card declined", name: "PaymentError", stack: "at pay" },
    fields: { orderId: "order_7", nested: { attempt: 2 } },
    level,
    message: `a ${level} line`,
    time: "2026-12-26T10:00:00.000Z",
  };
}

/** Register the shared cases for one provider. */
export function loggerContract(
  name: string,
  makeProvider: () => LogProvider,
  options: LoggerContractOptions = {}
): void {
  /** Write one event, and return what `write` returned and the records it added. */
  function write(input: LogEvent) {
    const logged: unknown[] = [];
    for (const method of CONSOLE) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.length === 1 ? args[0] : args);
      });
    }
    const before = options.written?.().length ?? 0;
    const returned: unknown = makeProvider().write(
      options.env?.() ?? {},
      input
    );
    const records =
      options.written === undefined ? logged : options.written().slice(before);
    return { records, returned };
  }

  describe(`${name}: the logger provider contract`, () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("declares a name", () => {
      expect(makeProvider().name).toMatch(/^\S+$/);
    });

    it.each(LEVELS)("writes one record for a %s event", (level) => {
      const { records } = write(event(level));
      expect(records).toHaveLength(1);
      const text = JSON.stringify(records[0]);
      expect(text).toContain(level);
      expect(text).toContain(`a ${level} line`);
    });

    it("keeps the time, the fields and the error", () => {
      const { records } = write(event("error"));
      const text = JSON.stringify(records);
      for (const part of [
        "2026-12-26T10:00:00.000Z",
        "order_7",
        "attempt",
        "card declined",
        "PaymentError",
      ]) {
        expect(text).toContain(part);
      }
    });

    // A caller never awaits a log line, so a promise here floats and dies with the Worker.
    it("returns nothing to wait for", () => {
      expect(write(event("info")).returned).toBeUndefined();
    });

    it("leaves the event as it was", () => {
      const input = event("warn");
      write(input);
      expect(input).toStrictEqual(event("warn"));
    });
  });
}
