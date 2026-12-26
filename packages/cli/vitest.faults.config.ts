import { fileURLToPath } from "node:url";
import { mergeConfig } from "vitest/config";
import modules from "./vitest.modules.config.ts";

// Runs `test/contracts/*.vitest.ts`, whose tests fail by design. Start it through
// `scripts/contract-faults.test.ts`, which reads the report.
const config = mergeConfig(modules, {
  root: fileURLToPath(new URL("test/contracts", import.meta.url)),
  test: {
    silent: true,
    // Every case of a `good` group, and in `fault | <suite> | <title>`, with or
    // without a ` | <label>`, the case with that title.
    testNamePattern:
      /^good \| |^fault \| [^|]+ \| (?<title>.+?)(?: \| [^|]+)?\W+fault: .*\W\k<title>/,
  },
});
config.test.include = ["*.vitest.ts"];
config.test.exclude = [];

export default config;
