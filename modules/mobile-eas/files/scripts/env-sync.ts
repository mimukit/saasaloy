#!/usr/bin/env node
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { findService } from "@repo/env/services";
import { sources } from "@repo/env/sources";
import { parseSyncArgs, PUBLIC_PREFIX, syncEnvironments } from "./eas-env.ts";
import type { Command } from "./eas-env.ts";

// `pnpm mobile:env:sync [--environment <name>]... [--dry-run]`: copy the `EXPO_PUBLIC_*`
// values of the `mobile` service from the value source (`ENV_SOURCE`) to the EAS
// environments, so an EAS build or update bundles the same values `pnpm env:setup` writes.
// `--dry-run` prints the `eas env:create` calls and runs none.

const appDir = path.resolve(import.meta.dirname, "..");
const root = path.resolve(appDir, "../..");

async function load(environment: "dev" | "prod"): Promise<Map<string, string>> {
  const service = findService("mobile");
  if (!service) {
    throw new Error(
      "packages/env has no mobile service row. Run `saasaloy add mobile` again."
    );
  }
  const values = await sources.select(process.env.ENV_SOURCE).load({
    root,
    service,
    environment,
    processEnv: process.env,
  });
  // A production value the shell exports wins over the source, as it does in a deploy,
  // so CI can pass one key as a variable.
  if (environment === "prod") {
    for (const [key, value] of Object.entries(process.env)) {
      if (key.startsWith(PUBLIC_PREFIX) && typeof value === "string") {
        values.set(key, value);
      }
    }
  }
  return values;
}

async function run(command: Command): Promise<number> {
  const child = spawn(command.command, command.args, {
    cwd: appDir,
    stdio: "inherit",
  });
  const [code] = (await once(child, "close")) as [number | null];
  return code ?? 1;
}

try {
  await syncEnvironments(parseSyncArgs(process.argv.slice(2)), {
    load,
    run,
    log: (line) => {
      process.stdout.write(`${line}\n`);
    },
  });
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`
  );
  process.exitCode = 1;
}
