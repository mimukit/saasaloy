import { randomBytes } from "node:crypto";
import path from "node:path";
import {
  blankAllowedKeys,
  describeMissing,
  generatedKeys,
  incompleteKeys,
} from "./check.ts";
import { parseValues, planEnv } from "./dotenv.ts";
import {
  readEnvFile,
  readLegacyDevVars,
  removeLegacyDevVars,
  writeEnvFile,
} from "./env-file.ts";
import { readExample } from "./example.ts";
import { CHECKOUT_OWNED_KEYS } from "./services.ts";
import type { Environment, Service } from "./services.ts";
import { EnvError } from "./sources.ts";
import type { EnvSource } from "./sources.ts";

// `pnpm env:setup` end to end: load every service's values first, check them all, and only
// then write. A failed load or a failed check leaves every file exactly as it was.

export interface ServiceReport {
  service: string;
  file: string;
  created: boolean;
  /** Keys the source holds that the example does not list for this service. */
  extraKeys: string[];
  /** Keys this run made a random local value for. Names only, never the values. */
  generatedKeys: string[];
  /** True when a leftover `.dev.vars` beside this file was carried across and deleted. */
  migrated: boolean;
}

export type SetupReport =
  | { kind: "written"; services: ServiceReport[] }
  | { kind: "kept"; files: string[]; reason: string };

/** The `.dev.vars` this capability replaced, beside a service's `.env`. */
export function legacyDevVarsPath(file: string): string {
  return path.join(path.dirname(file), ".dev.vars");
}

/** A service row that names a file, which is every row `env:setup` can write. */
type FileService = Service & { file: string };

function hasFile(service: Service): service is FileService {
  return service.file !== undefined;
}

/** The first value any of the services' files already holds for `key`. */
function heldValue(
  root: string,
  services: FileService[],
  key: string
): string | undefined {
  for (const service of services) {
    const value = readEnvFile(path.join(root, service.file)).values.get(key);
    if (value !== undefined && value !== "") {
      return value;
    }
  }
  return undefined;
}

export async function setupServices(options: {
  root: string;
  environment: Environment;
  services: Service[];
  source: EnvSource;
  processEnv: Record<string, string | undefined>;
}): Promise<SetupReport> {
  const { root, environment, source, processEnv } = options;
  // A row with no file, such as `deploy`, holds values a tool loads in memory.
  const services = options.services.filter(hasFile);

  for (const service of services) {
    if (environment === "prod" && service.file.startsWith("apps/")) {
      throw new Error(
        `Refusing to write production values to ${service.file}. wrangler dev and vite dev both read that file.`
      );
    }
  }

  const planned: {
    service: FileService;
    example: string[];
    effective: Map<string, string>;
    target: string;
    exists: boolean;
    legacy: string | undefined;
    generated: string[];
    plan: ReturnType<typeof planEnv>;
  }[] = [];
  // One value per key for the whole run, so two services that read a key agree on it.
  const generatedValues = new Map<string, string>();

  try {
    for (const service of services) {
      const example = readExample(root, service.name);
      const target = path.join(root, service.file);
      const existing = readEnvFile(target);
      const legacyPath = legacyDevVarsPath(target);
      const legacy = readLegacyDevVars(legacyPath);

      // A checkout-owned key keeps whatever this checkout already set, whether that came
      // from `.env` or from the `.dev.vars` this run is about to retire.
      const keep = new Map<string, string>();
      for (const key of CHECKOUT_OWNED_KEYS) {
        const value = existing.values.get(key) ?? legacy.get(key);
        if (value !== undefined && value !== "") {
          keep.set(key, value);
        }
      }

      const values = new Map(
        await source.load({ root, service, environment, processEnv })
      );
      // A value already on disk answers a key the source does not hold, which is what
      // carries a developer's hand-typed `.dev.vars` across.
      for (const [key, value] of [...legacy, ...existing.values]) {
        const held = values.get(key);
        if (value !== "" && (held === undefined || held === "")) {
          values.set(key, value);
        }
      }

      // A `# @required-when` key reads its condition from the values this file gets.
      const effective = new Map([...values, ...keep]);
      const blankAllowed = blankAllowedKeys(example, effective);

      // The value goes into the service's file and not into the value source: the next run
      // finds it on disk and keeps it, and the source may be a file another checkout shares.
      const generated: string[] = [];
      for (const key of environment === "dev" ? generatedKeys(example) : []) {
        if (
          (effective.get(key) ?? "") !== "" ||
          blankAllowed.has(key) ||
          service.omit.includes(key)
        ) {
          continue;
        }
        const value =
          generatedValues.get(key) ??
          heldValue(root, services, key) ??
          randomBytes(32).toString("base64");
        generatedValues.set(key, value);
        values.set(key, value);
        effective.set(key, value);
        generated.push(key);
      }

      planned.push({
        service,
        example,
        effective,
        target,
        exists: existing.exists,
        legacy: legacy.size > 0 ? legacyPath : undefined,
        generated,
        plan: planEnv({
          example,
          values,
          blankOnPurpose: blankAllowed,
          keep,
          omit: service.omit,
        }),
      });
    }
  } catch (error) {
    if (!(error instanceof EnvError && error.code === "unreachable")) {
      throw error;
    }
    return keepComplete(root, services, error.message);
  }

  const missing = planned.flatMap(({ service, example, effective, plan }) =>
    plan.missingKeys.length > 0
      ? [
          `${service.name} has no value for ${describeMissing(example, effective, plan.missingKeys).join(", ")}`,
        ]
      : []
  );
  if (missing.length > 0) {
    throw new Error(
      `${missing.join("; ")}. Set them at the value source, or mark them "# Blank on purpose" in packages/env/.env.example.`
    );
  }

  return {
    kind: "written",
    services: planned.map((entry) => {
      const { service, target, exists, legacy, plan } = entry;
      writeEnvFile(target, plan.lines);
      const migrated = legacy !== undefined && removeLegacyDevVars(legacy);
      return {
        service: service.name,
        file: service.file,
        created: !exists,
        extraKeys: plan.extraKeys,
        generatedKeys: entry.generated,
        migrated,
      };
    }),
  };
}

/** The source did not answer: keep every file when all are complete, and fail otherwise. */
function keepComplete(
  root: string,
  services: FileService[],
  reason: string
): SetupReport {
  const problems = services.flatMap((service) => {
    const file = readEnvFile(path.join(root, service.file));
    if (!file.exists) {
      return [`${service.file} does not exist`];
    }
    const example = readExample(root, service.name);
    const missing = incompleteKeys(example, file.values, service.omit);
    return missing.length > 0
      ? [
          `${service.file} has no value for ${describeMissing(example, file.values, missing).join(", ")}`,
        ]
      : [];
  });
  if (problems.length > 0) {
    throw new Error(
      `${reason} ${problems.join("; ")}, so there is nothing safe to keep.`
    );
  }
  return {
    kind: "kept",
    files: services.map((service) => service.file),
    reason,
  };
}

/**
 * `pnpm env:setup --example`, for CI only: write each service's `.env` from the defaults in
 * `packages/env/.env.example` and nothing else. It reads no value source, keeps nothing
 * already on disk and refuses nothing. A key with no default is written blank, so a build
 * that needs it fails later and names the key. Give such a key a default in the example.
 * A `# @generate-local` key stays blank too: a random value would change each service's
 * `.env` on every CI run, and Turborepo hashes that file for its build cache.
 */
export function writeExampleDefaults(options: {
  root: string;
  services: Service[];
}): ServiceReport[] {
  const { root } = options;
  return options.services.filter(hasFile).map((service) => {
    const example = readExample(root, service.name);
    const target = path.join(root, service.file);
    const { exists } = readEnvFile(target);
    // The plan's `missingKeys` goes unread: this mode refuses nothing.
    const plan = planEnv({
      example,
      values: parseValues(example),
      blankOnPurpose: new Set(),
      keep: new Map(),
      omit: service.omit,
    });
    writeEnvFile(target, plan.lines);
    return {
      service: service.name,
      file: service.file,
      created: !exists,
      extraKeys: [],
      generatedKeys: [],
      migrated: false,
    };
  });
}
