import { afterEach, describe, expect, it } from "vitest";
import type { SelectPrompt } from "./cli.js";
import { main, printHelp, readVersion, runCli } from "./cli.js";
import type { Command, CommandRegistry } from "./commands/index.js";
import { COMMANDS } from "./commands/index.js";
import {
  EXIT_FAILURE,
  EXIT_REFUSED,
  EXIT_WORK_PENDING,
  RefusalError,
  REPORT_HINT,
} from "./lib/exit.js";

// Dispatch is exercised through the injected seam (`main(argv, deps)`) rather than a
// module mock — the package mocks nothing anywhere else, and a parameter already gives
// us the registry and the prompt.

const ORIGINAL_STDIN_TTY = process.stdin.isTTY;
const ORIGINAL_STDOUT_TTY = process.stdout.isTTY;

function setTTY(value: boolean): void {
  process.stdin.isTTY = value;
  process.stdout.isTTY = value;
}

interface Capture {
  out: string[];
  err: string[];
  restore: () => void;
}

// console.log/error carry the help text; clack's `cancel` writes straight to the
// stream, so that is swallowed too rather than painted across the test report.
function capture(): Capture {
  const out: string[] = [];
  const err: string[] = [];
  const originalLog = console.log;
  const originalError = console.error;
  const originalWrite = process.stdout.write.bind(process.stdout);
  console.log = (...args: unknown[]) => {
    out.push(args.map(String).join(" "));
  };
  console.error = (...args: unknown[]) => {
    err.push(args.map(String).join(" "));
  };
  process.stdout.write = () => true;
  return {
    out,
    err,
    restore() {
      console.log = originalLog;
      console.error = originalError;
      process.stdout.write = originalWrite;
    },
  };
}

interface Recorded {
  command: Command;
  calls: string[][];
}

function recordCommand(description: string, code = 0): Recorded {
  const calls: string[][] = [];
  return {
    calls,
    command: {
      describe: description,
      run(argv: string[]) {
        calls.push(argv);
        return code;
      },
    },
  };
}

type SelectArgs = Parameters<SelectPrompt>[0];

interface RecordedSelect {
  select: SelectPrompt;
  calls: SelectArgs[];
}

function recordSelect(result: string | symbol): RecordedSelect {
  const calls: SelectArgs[] = [];
  return {
    calls,
    select(opts) {
      calls.push(opts);
      return Promise.resolve(result);
    },
  };
}

// The real clack cancel symbol is module-private, so tests pair their own symbol with
// an `isCancel` that recognises it — the same shape `@clack/prompts` exports.
const CANCELLED = Symbol("test:cancel");
const isCancel = (value: unknown): value is symbol => typeof value === "symbol";

const init = recordCommand("scaffold a project", 0);
const add = recordCommand("apply a module", 7);
const registry: CommandRegistry = { init: init.command, add: add.command };

afterEach(() => {
  process.stdin.isTTY = ORIGINAL_STDIN_TTY;
  process.stdout.isTTY = ORIGINAL_STDOUT_TTY;
  init.calls.length = 0;
  add.calls.length = 0;
});

describe(printHelp, () => {
  it("names the exit codes and the debug switch", () => {
    const captured = capture();
    try {
      printHelp(COMMANDS);
    } finally {
      captured.restore();
    }
    const text = captured.out.join("\n");

    expect(text).toContain("Exit codes:");
    expect(text).toContain("refused");
    expect(text).toContain("SAASALOY_DEBUG");
    expect(text).toContain("--version");
  });

  it("lists every command in the registry it is given", () => {
    const captured = capture();
    try {
      printHelp(registry);
    } finally {
      captured.restore();
    }
    const text = captured.out.join("\n");
    for (const [name, command] of Object.entries(registry)) {
      expect(text).toContain(name);
      expect(text).toContain(command.describe);
    }
  });

  it("renders the real registry, so a new command needs no second list", () => {
    const captured = capture();
    try {
      printHelp(COMMANDS);
    } finally {
      captured.restore();
    }
    const text = captured.out.join("\n");
    for (const name of Object.keys(COMMANDS)) {
      expect(text).toContain(name);
    }
  });
});

describe("main — explicit help", () => {
  it.each(["--help", "-h", "help"])(
    "prints help and exits 0 for %s, even on a TTY",
    async (flag) => {
      setTTY(true);
      const picker = recordSelect("init");
      const captured = capture();
      let code: number;
      try {
        code = await main([flag], {
          registry,
          select: picker.select,
          isCancel,
        });
      } finally {
        captured.restore();
      }

      expect(code).toBe(0);
      expect(picker.calls).toHaveLength(0);
      expect(captured.out.join("\n")).toContain("Usage:");
      expect(init.calls).toHaveLength(0);
    }
  );
});

describe("main — dispatch", () => {
  it("runs a known command with the remaining argv and returns its code", async () => {
    const captured = capture();
    let code: number;
    try {
      code = await main(["add", "waitlist", "--dry-run"], { registry });
    } finally {
      captured.restore();
    }

    expect(code).toBe(7);
    expect(add.calls).toStrictEqual([["waitlist", "--dry-run"]]);
  });

  it("errors, prints help and exits 2 on an unknown command — on a TTY too", async () => {
    setTTY(true);
    const picker = recordSelect("init");
    const captured = capture();
    let code: number;
    try {
      code = await main(["nope"], {
        registry,
        select: picker.select,
        isCancel,
      });
    } finally {
      captured.restore();
    }

    expect(code).toBe(2);
    expect(captured.err.join("\n")).toContain("nope");
    expect(captured.out.join("\n")).toContain("Usage:");
    expect(picker.calls).toHaveLength(0);
  });

  // The registry is a plain object, so it inherits these from Object.prototype and each
  // one is truthy. Looked up without an own-key check they sail past the unknown-command
  // guard and blow up on `.run`, turning a typo into a stack trace.
  it.each([
    "toString",
    "constructor",
    "valueOf",
    "hasOwnProperty",
    "__proto__",
  ])("treats the inherited property %s as an unknown command", async (name) => {
    const captured = capture();
    let code: number;
    try {
      code = await main([name], { registry });
    } finally {
      captured.restore();
    }

    expect(code).toBe(2);
    expect(captured.err.join("\n")).toContain(name);
    expect(captured.out.join("\n")).toContain("Usage:");
    expect(init.calls).toHaveLength(0);
    expect(add.calls).toHaveLength(0);
  });
});

describe("main — bare invocation without a TTY", () => {
  it("prints exactly the help output and exits 0, never opening the picker", async () => {
    setTTY(false);
    const picker = recordSelect("init");

    const expected = capture();
    try {
      printHelp(registry);
    } finally {
      expected.restore();
    }

    const captured = capture();
    let code: number;
    try {
      code = await main([], { registry, select: picker.select, isCancel });
    } finally {
      captured.restore();
    }

    expect(code).toBe(0);
    expect(captured.out).toStrictEqual(expected.out);
    expect(picker.calls).toHaveLength(0);
    expect(init.calls).toHaveLength(0);
  });

  it("falls back when only one of the two streams is a TTY", async () => {
    process.stdin.isTTY = true;
    process.stdout.isTTY = false;
    const picker = recordSelect("init");
    const captured = capture();
    let code: number;
    try {
      code = await main([], { registry, select: picker.select, isCancel });
    } finally {
      captured.restore();
    }

    expect(code).toBe(0);
    expect(picker.calls).toHaveLength(0);
  });
});

describe("main — bare invocation on a TTY", () => {
  it("offers one option per registry entry, in registry order, hinted by its describe", async () => {
    setTTY(true);
    const picker = recordSelect("init");
    const captured = capture();
    try {
      await main([], { registry, select: picker.select, isCancel });
    } finally {
      captured.restore();
    }

    expect(picker.calls).toHaveLength(1);
    expect(picker.calls[0]?.options).toStrictEqual(
      Object.keys(registry).map((name) => ({
        value: name,
        label: name,
        hint: registry[name]?.describe,
      }))
    );
  });

  it("runs the picked command with no argv and returns its code", async () => {
    setTTY(true);
    const picker = recordSelect("add");
    const captured = capture();
    let code: number;
    try {
      code = await main([], { registry, select: picker.select, isCancel });
    } finally {
      captured.restore();
    }

    expect(code).toBe(7);
    expect(add.calls).toStrictEqual([[]]);
  });

  it("prints no help above the picker — the option hints already carry it", async () => {
    setTTY(true);
    const picker = recordSelect("init");
    const captured = capture();
    try {
      await main([], { registry, select: picker.select, isCancel });
    } finally {
      captured.restore();
    }

    expect(captured.out.join("\n")).not.toContain("Usage:");
  });

  it("exits 1 without a stack trace when the picker is cancelled", async () => {
    setTTY(true);
    const picker = recordSelect(CANCELLED);
    const captured = capture();
    let code: number;
    try {
      code = await main([], { registry, select: picker.select, isCancel });
    } finally {
      captured.restore();
    }

    expect(code).toBe(1);
    expect(init.calls).toHaveLength(0);
    expect(add.calls).toHaveLength(0);
  });
});

// A bug report that cannot name the build is a bug report nobody can reproduce, and
// until #98 there was no `--version` handler at all.
describe("main — version", () => {
  it.each(["--version", "-v", "version"])(
    "prints the package version for %s and exits 0",
    async (flag) => {
      const captured = capture();
      let code: number;
      try {
        code = await main([flag], { registry });
      } finally {
        captured.restore();
      }

      expect(code).toBe(0);
      expect(captured.out.join("\n").trim()).toBe(await readVersion());
      expect(init.calls).toHaveLength(0);
    }
  );

  it("reads a real version off the package, not a placeholder", async () => {
    await expect(readVersion()).resolves.toMatch(/^\d+\.\d+\.\d+/);
  });
});

// #359: an error that escapes a command is a bug, so the bootstrap's catch sends the agent
// to the report runbook. A cancel, a refusal, exit 3 and any `--json` run stay quiet.
describe("runCli — the report hint (#359)", () => {
  function registryWith(run: Command["run"]): CommandRegistry {
    return { boom: { describe: "test command", run } };
  }

  async function runQuiet(
    argv: string[],
    deps: Parameters<typeof runCli>[1]
  ): Promise<{ code: number; err: string }> {
    const captured = capture();
    try {
      const code = await runCli(argv, deps);
      return { code, err: captured.err.join("\n") };
    } finally {
      captured.restore();
    }
  }

  it("prints the failure and then the hint on stderr after an unhandled error", async () => {
    const { code, err } = await runQuiet(["boom"], {
      registry: registryWith(() => {
        throw new Error("registry unreachable");
      }),
    });

    expect(code).toBe(EXIT_FAILURE);
    expect(err.split("\n")).toStrictEqual([
      "registry unreachable",
      REPORT_HINT,
    ]);
  });

  it("prints no hint after an unhandled error under --json", async () => {
    const { code, err } = await runQuiet(["boom", "--json"], {
      registry: registryWith(() => {
        throw new Error("registry unreachable");
      }),
    });

    expect(code).toBe(EXIT_FAILURE);
    expect(err).toContain("registry unreachable");
    expect(err).not.toContain(REPORT_HINT);
  });

  it("prints no hint after an unhandled refusal, which exits 2", async () => {
    const { code, err } = await runQuiet(["boom"], {
      registry: registryWith(() => {
        throw new RefusalError("invalid saasaloy.json");
      }),
    });

    expect(code).toBe(EXIT_REFUSED);
    expect(err).not.toContain(REPORT_HINT);
  });

  it("prints no hint when a command returns 1, 2 or 3 on its own", async () => {
    for (const exit of [EXIT_FAILURE, EXIT_REFUSED, EXIT_WORK_PENDING]) {
      const { code, err } = await runQuiet(["boom"], {
        registry: registryWith(() => exit),
      });

      expect(code).toBe(exit);
      expect(err).not.toContain(REPORT_HINT);
    }
  });

  it("prints no hint when the picker is cancelled", async () => {
    setTTY(true);
    const { code, err } = await runQuiet([], {
      registry,
      select: recordSelect(CANCELLED).select,
      isCancel,
    });

    expect(code).toBe(EXIT_FAILURE);
    expect(err).not.toContain(REPORT_HINT);
  });
});
