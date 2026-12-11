// The pure half of `pnpm mobile:env:sync`: which keys go to EAS, and the `eas env:create`
// calls that put them there. `env-sync.ts` loads the values and runs the calls.
//
// Only `EXPO_PUBLIC_*` keys leave the project. Expo inlines them into the app bundle, so
// they are public anyway; every other key stays out, whatever service a source files it
// under.

/** The EAS environments, one per build profile in `eas.json`. */
export const EAS_ENVIRONMENTS = [
  "development",
  "preview",
  "production",
] as const;

export type EasEnvironment = (typeof EAS_ENVIRONMENTS)[number];

/** The prefix Expo exposes to the bundle. */
export const PUBLIC_PREFIX = "EXPO_PUBLIC_";

/**
 * The value source environment each EAS environment reads. `development` builds talk to
 * an api on this machine, and `preview` builds are tested against the deployed api.
 */
export const SOURCE_ENVIRONMENT: Record<EasEnvironment, "dev" | "prod"> = {
  development: "dev",
  preview: "prod",
  production: "prod",
};

export interface Command {
  command: string;
  args: string[];
}

export interface SyncOptions {
  environments: EasEnvironment[];
  dryRun: boolean;
}

/** The `EXPO_PUBLIC_*` entries of `values`, sorted by key. */
export function publicValues(values: Map<string, string>): Map<string, string> {
  return new Map(
    [...values]
      .filter(([key]) => key.startsWith(PUBLIC_PREFIX))
      .toSorted(([a], [b]) => a.localeCompare(b))
  );
}

/** Keys that hold no value. EAS refuses a blank value, so the sync stops on one. */
export function blankKeys(values: Map<string, string>): string[] {
  return [...values]
    .filter(([, value]) => value.trim() === "")
    .map(([key]) => key);
}

/** One `eas env:create` call for each `EXPO_PUBLIC_*` key, overwriting the old value. */
export function envCreateCommands(
  environment: EasEnvironment,
  values: Map<string, string>
): Command[] {
  return [...publicValues(values)].map(([name, value]) => ({
    command: "pnpm",
    args: [
      "exec",
      "eas",
      "env:create",
      "--environment",
      environment,
      "--name",
      name,
      "--value",
      value,
      "--type",
      "string",
      "--visibility",
      "plaintext",
      "--scope",
      "project",
      "--force",
      "--non-interactive",
    ],
  }));
}

/** A command as one line, for `--dry-run` and the log. */
export function commandLine(command: Command): string {
  const quote = (part: string): string =>
    /^[\w./:@=-]+$/u.test(part) ? part : `'${part.replaceAll("'", "'\\''")}'`;
  return [command.command, ...command.args].map(quote).join(" ");
}

function isEnvironment(value: string): value is EasEnvironment {
  return EAS_ENVIRONMENTS.some((environment) => environment === value);
}

/**
 * `[--environment <name>]... [--dry-run]`. No `--environment` means all three. A name
 * EAS does not have, or an option this script does not take, throws.
 */
export function parseSyncArgs(args: string[]): SyncOptions {
  const environments: EasEnvironment[] = [];
  let dryRun = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--environment") {
      const value = args[index + 1] ?? "";
      if (!isEnvironment(value)) {
        throw new Error(
          `--environment takes ${EAS_ENVIRONMENTS.join(", ")}. Got "${value}".`
        );
      }
      if (!environments.includes(value)) {
        environments.push(value);
      }
      index += 1;
    } else {
      throw new Error(
        `Unknown option ${String(arg)}. This command takes --environment and --dry-run.`
      );
    }
  }
  return {
    environments:
      environments.length > 0 ? environments : [...EAS_ENVIRONMENTS],
    dryRun,
  };
}

export interface SyncDeps {
  /** The mobile service's values from the value source, for one source environment. */
  load: (environment: "dev" | "prod") => Promise<Map<string, string>>;
  /** Run one command and answer with its exit code. */
  run: (command: Command) => Promise<number>;
  log: (line: string) => void;
}

/**
 * Load every environment first and stop on a blank `EXPO_PUBLIC_*` key before any call,
 * so a half-synced EAS project never happens because of a missing value. Then run each
 * call in order, or print it under `--dry-run`. Throws on the first call that fails.
 */
export async function syncEnvironments(
  options: SyncOptions,
  deps: SyncDeps
): Promise<Command[]> {
  const planned: Command[] = [];
  const problems: string[] = [];
  for (const environment of options.environments) {
    const values = publicValues(
      await deps.load(SOURCE_ENVIRONMENT[environment])
    );
    const blank = blankKeys(values);
    if (blank.length > 0) {
      problems.push(
        `${environment} (${SOURCE_ENVIRONMENT[environment]} values) has no value for ${blank.join(", ")}.`
      );
    }
    if (values.size === 0) {
      deps.log(`${environment}: no ${PUBLIC_PREFIX}* key to sync.`);
    }
    planned.push(...envCreateCommands(environment, values));
  }
  if (problems.length > 0) {
    throw new Error(
      `${problems.join("\n")}\nSet each value at the value source. Nothing was sent to EAS.`
    );
  }
  for (const command of planned) {
    deps.log(
      `${options.dryRun ? "would run" : "run"}: ${commandLine(command)}`
    );
    if (!options.dryRun) {
      const code = await deps.run(command);
      if (code !== 0) {
        throw new Error(`${commandLine(command)} exited with ${code}.`);
      }
    }
  }
  return planned;
}
