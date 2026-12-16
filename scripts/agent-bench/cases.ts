// The selection cases under `scripts/agent-bench/cases/` and the rule that every module
// under `modules/` sits in at least one of them (issue #431). A new module without a case
// fails `./cases.test.ts`, so the benchmark never goes blind to it.
//
// Imports node: builtins only. Node 24 strips the types.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export interface Probe {
  /** A shell command run against the task's dev servers; `$API_URL` is the api origin. */
  run: string;
  /** A substring the command's output must hold. */
  expect: string;
}

export interface Case {
  id: string;
  /** The owner's words. Never names an expected module. */
  need: string;
  /** Every module the need uses outside the golden base, with a provider for each core. */
  modules: string[];
  /**
   * Modules a correct answer may also name, and need not: a module the need asks for in
   * other words, or the dependency and provider such a module takes. Never required.
   */
  allowed?: string[];
  provider?: { key: string; value: string };
  /**
   * Placeholder values for the vendor secrets the need says the owner already has. The
   * wiring stage writes them into the copy's `packages/env/.env` before the call, and the
   * selection stage never does, because the keys would give its answer away.
   */
  secrets?: Record<string, string>;
  /** Required env keys only: a key in a descriptor's `envOptional` is not expected. */
  env: string[];
  probe?: Probe;
}

/** A case as read from disk, with the file it came from for the problem messages. */
export interface LoadedCase {
  file: string;
  value: unknown;
}

export interface ModuleInfo {
  name: string;
  dependsOn: string[];
  envVars: string[];
  /** The cores this module registers a provider for, from its `<core>.providers` rows. */
  providerFor: string[];
}

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PROVIDER_KEY = /^[A-Z][A-Z0-9]*_PROVIDER$/;

export function casesDir(root: string): string {
  return join(root, "scripts", "agent-bench", "cases");
}

/** Every module folder under `modules/`, sorted; files such as `README.md` are skipped. */
export function moduleFolders(root: string): string[] {
  const dir = join(root, "modules");
  return readdirSync(dir)
    .filter((name) => statSync(join(dir, name)).isDirectory())
    .toSorted();
}

export function loadModules(root: string): ModuleInfo[] {
  return moduleFolders(root).map((name) => {
    const raw = readFileSync(
      join(root, "modules", name, "registry-item.json"),
      "utf-8"
    );
    const descriptor = JSON.parse(raw) as {
      dependsOn?: string[];
      envVars?: Record<string, string>;
      entries?: { table?: string }[];
    };
    const providerFor = (descriptor.entries ?? []).flatMap(({ table }) =>
      table?.endsWith(".providers") === true
        ? [table.slice(0, -".providers".length)]
        : []
    );
    return {
      dependsOn: descriptor.dependsOn ?? [],
      envVars: Object.keys(descriptor.envVars ?? {}),
      name,
      providerFor,
    };
  });
}

/** The raw entries of every case file, unvalidated: `coverageProblems` judges them. */
export function readCaseFiles(root: string): LoadedCase[] {
  const dir = casesDir(root);
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .toSorted()
    .flatMap((file) => {
      const parsed: unknown = JSON.parse(
        readFileSync(join(dir, file), "utf-8")
      );
      if (!Array.isArray(parsed)) {
        throw new TypeError(
          `scripts/agent-bench/cases/${file} must hold a JSON array of cases`
        );
      }
      return parsed.map((value: unknown) => ({ file, value }));
    });
}

/** The cases, or a throw listing every problem, so a bad case file never runs a stage. */
export function loadCases(root: string, golden: readonly string[]): Case[] {
  const loaded = readCaseFiles(root);
  const problems = coverageProblems({
    cases: loaded,
    golden,
    modules: loadModules(root),
  });
  if (problems.length > 0) {
    throw new Error(`agent-bench cases are invalid:\n${problems.join("\n")}`);
  }
  return loaded.map(({ value }) => value as Case);
}

/** A case whose modules the golden base already holds proves nothing as a wiring task. */
export function isSelectionOnly(
  testCase: Case,
  golden: readonly string[]
): boolean {
  return testCase.modules.every((name) => golden.includes(name));
}

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

/**
 * True when `need` says `module`: whole word, any case, a hyphen read as a hyphen, a space,
 * an underscore or nothing, with an optional plural. "Payments" names `payment`, and
 * "API keys" names `api-keys`; "OpenAI" does not name `ai`.
 */
export function namesModule(need: string, module: string): boolean {
  const body = module.split("-").map(escapeRegExp).join("[-\\s_]?");
  return new RegExp(`(?<![a-z0-9])${body}(?:s|es)?(?![a-z0-9])`, "i").test(
    need
  );
}

function isStringList(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function shapeProblems(where: string, value: unknown): string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return [`${where}: a case must be an object`];
  }
  const record = value as Record<string, unknown>;
  const problems: string[] = [];
  if (typeof record.id !== "string" || !ID.test(record.id)) {
    problems.push(`${where}: "id" must be a kebab-case string`);
  }
  if (typeof record.need !== "string" || record.need.trim() === "") {
    problems.push(`${where}: "need" must be a non-empty string`);
  }
  if (!isStringList(record.modules) || record.modules.length === 0) {
    problems.push(
      `${where}: "modules" must be a non-empty list of module names`
    );
  }
  if (record.allowed !== undefined && !isStringList(record.allowed)) {
    problems.push(`${where}: "allowed" must be a list of module names`);
  }
  if (
    record.secrets !== undefined &&
    (typeof record.secrets !== "object" ||
      record.secrets === null ||
      Array.isArray(record.secrets) ||
      !Object.values(record.secrets).every(
        (secret) => typeof secret === "string" && secret !== ""
      ))
  ) {
    problems.push(
      `${where}: "secrets" must map env keys to non-empty placeholder values`
    );
  }
  if (!isStringList(record.env)) {
    problems.push(`${where}: "env" must be a list of env keys`);
  }
  if (record.provider !== undefined) {
    const provider = record.provider as Record<string, unknown> | null;
    if (
      typeof provider !== "object" ||
      provider === null ||
      typeof provider.key !== "string" ||
      !PROVIDER_KEY.test(provider.key) ||
      typeof provider.value !== "string" ||
      provider.value === ""
    ) {
      problems.push(
        `${where}: "provider" must be { "key": "<CAP>_PROVIDER", "value": "<name>" }`
      );
    }
  }
  if (record.probe !== undefined) {
    const probe = record.probe as Record<string, unknown> | null;
    if (
      typeof probe !== "object" ||
      probe === null ||
      typeof probe.run !== "string" ||
      probe.run === "" ||
      typeof probe.expect !== "string" ||
      probe.expect === ""
    ) {
      problems.push(
        `${where}: "probe" must be { "run": "<command>", "expect": "<text>" }`
      );
    }
  }
  const known = new Set([
    "id",
    "need",
    "modules",
    "allowed",
    "provider",
    "secrets",
    "env",
    "probe",
  ]);
  for (const key of Object.keys(record)) {
    if (!known.has(key)) {
      problems.push(`${where}: unknown field "${key}"`);
    }
  }
  return problems;
}

/** Problems with one well-formed case against the module descriptors. */
function caseProblems(
  where: string,
  testCase: Case,
  byName: Map<string, ModuleInfo>,
  golden: ReadonlySet<string>
): string[] {
  const problems: string[] = [];
  const own = new Set(testCase.modules);
  const missing = testCase.modules.filter((name) => !byName.has(name));
  for (const name of missing) {
    problems.push(
      `${where}: names module "${name}", which has no folder under modules/`
    );
  }
  for (const name of testCase.allowed ?? []) {
    if (!byName.has(name)) {
      problems.push(
        `${where}: allows module "${name}", which has no folder under modules/`
      );
    } else if (own.has(name) || golden.has(name)) {
      problems.push(
        `${where}: allows module "${name}", which the case expects or the golden base holds`
      );
    }
  }
  if (missing.length > 0) {
    return problems;
  }
  for (const name of testCase.modules) {
    if (namesModule(testCase.need, name)) {
      problems.push(`${where}: the need names its expected module "${name}"`);
    }
  }
  const infos = testCase.modules.flatMap((name) => byName.get(name) ?? []);
  // The golden base already holds its own modules, so only a dependency outside it is one
  // the agent has to add, and so has to name.
  for (const info of infos) {
    for (const dependency of info.dependsOn) {
      if (!own.has(dependency) && !golden.has(dependency)) {
        problems.push(
          `${where}: "${info.name}" depends on "${dependency}", which the case omits`
        );
      }
    }
  }
  const cores = new Set(
    [...byName.values()].flatMap((info) => info.providerFor)
  );
  for (const core of testCase.modules.filter((name) => cores.has(name))) {
    if (!infos.some((info) => info.providerFor.includes(core))) {
      problems.push(
        `${where}: "${core}" takes a provider, and the case names none`
      );
    }
  }
  const declared = new Set(
    infos.flatMap((info) => [
      ...info.envVars,
      ...info.dependsOn.flatMap((name) => byName.get(name)?.envVars ?? []),
    ])
  );
  for (const key of testCase.env) {
    if (!declared.has(key)) {
      problems.push(
        `${where}: env key "${key}" is declared by none of the case's modules`
      );
    }
  }
  if (
    testCase.provider !== undefined &&
    !testCase.env.includes(testCase.provider.key)
  ) {
    problems.push(
      `${where}: the provider key ${testCase.provider.key} is missing from "env"`
    );
  }
  for (const key of Object.keys(testCase.secrets ?? {})) {
    if (!testCase.env.includes(key) || key === testCase.provider?.key) {
      problems.push(
        `${where}: secret "${key}" is not one of the case's env keys other than the provider key`
      );
    }
  }
  // The agent learns the route and the text only from the need, so both must be in it.
  if (
    testCase.probe !== undefined &&
    !testCase.need.includes(testCase.probe.expect)
  ) {
    problems.push(
      `${where}: the need does not say the probe's text "${testCase.probe.expect}"`
    );
  }
  return problems;
}

/**
 * Every problem with the cases, as one line each; an empty list means the cases are good.
 * `golden` is the module set the base project already holds.
 */
export function coverageProblems(input: {
  cases: readonly LoadedCase[];
  modules: readonly ModuleInfo[];
  golden: readonly string[];
}): string[] {
  const byName = new Map(input.modules.map((info) => [info.name, info]));
  const golden = new Set(input.golden);
  const problems: string[] = [];
  const covered = new Set<string>();
  const ids = new Map<string, string>();
  for (const [index, { file, value }] of input.cases.entries()) {
    const label =
      typeof value === "object" && value !== null && "id" in value
        ? String(value.id)
        : index;
    const where = `${file} [${label}]`;
    const shape = shapeProblems(where, value);
    if (shape.length > 0) {
      problems.push(...shape);
      continue;
    }
    const testCase = value as Case;
    const earlier = ids.get(testCase.id);
    if (earlier === undefined) {
      ids.set(testCase.id, file);
    } else {
      problems.push(`${where}: duplicate id, first used in ${earlier}`);
    }
    for (const name of testCase.modules) {
      covered.add(name);
    }
    problems.push(...caseProblems(where, testCase, byName, golden));
  }
  for (const info of input.modules) {
    if (!covered.has(info.name)) {
      problems.push(
        `modules/${info.name}: no case in scripts/agent-bench/cases/ expects it`
      );
    }
  }
  return problems;
}
