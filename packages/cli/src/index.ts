#!/usr/bin/env node
// saasaloy CLI entrypoint. Bootstrap only: it flushes the output, which process.exit would
// cut short, and hands over the resolved exit code. Argument dispatch and the catch for an
// error that escapes a command live in cli.ts, and the command registry in
// commands/index.ts, so a test can import both without running the CLI.

import { runCli } from "./cli.js";
import { flushOutput } from "./lib/flush-output.js";

const code = await runCli(process.argv.slice(2));
await flushOutput();
process.exit(code);
