// Checks that a wiki page or an agent instruction file names only things that exist (plan 0114,
// Phase 5). A page that
// says "run `saasaloy add --dry`" after the flag is gone is wrong in a way no link check
// finds, so every command, flag, module name and env var a page puts in backticks is looked
// up in the code:
//
//   - a command and its flags: `scripts/llms-txt.ts` reads them (`llmsSurfaceProblems`), from
//     the command sources here, because the gate runs before the CLI is built;
//   - a module name: an argument of `saasaloy add` or `saasaloy remove`, or the folder in a
//     `modules/<name>` path, must be a folder under `modules/`;
//   - an env var: a span in SCREAMING_SNAKE_CASE must be a key some descriptor declares in
//     `envVars`, or one of OUTSIDE_ENV below.
//
//   - a repo path: a span whose first segment is a top-level folder of the repo or of a
//     generated project must resolve. See `pathProblems`.
//
// `scripts/docs-names.test.ts` runs it over every hand-written page in the wikimap and over the
// agent instructions (INSTRUCTION_GLOBS), so `pnpm test:scripts` catches a page that went stale. A generated page is skipped: the
// generator writes it from the code, `pnpm docs:check` keeps it current, and a module page
// quotes the module's skill, which also talks about the generated project's own flags and
// constants.
//
// "Exists" for a flag with no command and for an env var means the name appears in code the
// CLI or a scaffold ships: `packages/cli/src` (not its tests), `packages/cli/templates/base`
// and `modules/`. A page that names a flag a tool outside the repo owns, such as git's
// `--no-verify`, needs a line in OUTSIDE_FLAGS.
//
// Imports node: builtins and the repo's scripts only. Node 24 strips the types.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sourceCliSurface } from "./docs-generate.ts";
import { handWritten, readWikimap, WIKI_DIR } from "./docs-wikimap.ts";
import { llmsSurfaceProblems, releaseSkills } from "./llms-txt.ts";
import type { CliSurface } from "./llms-txt.ts";

/**
 * Env vars a page may name that no shipped code holds. Each entry needs a reason.
 */
export const OUTSIDE_ENV: Readonly<Record<string, string>> = {
  CLOUDFLARE_DEFAULT_ACCOUNT_ID:
    "read by the retired infra module's Pulumi stack, which the runbook moves a project off",
  PULUMI_CONFIG_PASSPHRASE:
    "read by Pulumi, which the retired infra module ran",
  BILLING_APP_URL:
    "a key of the retired billing module, which the subscription skill's upgrade guide renames",
  BILLING_LOCKOUT_DAYS:
    "a key of the retired billing module, which the subscription skill's upgrade guide renames",
  BILLING_PROVIDER:
    "a key of the retired billing module, which the subscription skill's upgrade guide renames",
  CANNOT_DELETE_A_PRE_DEFINED_ROLE:
    "an error code Better Auth answers, not an env var",
  CHAT_APPROVAL_SECRET:
    "an example key the ai-sdk skill tells the owner to add for tool approval",
  INVALID_ORIGIN: "an error code Better Auth answers, not an env var",
  MAX_RETRIES: "the template's example of an UPPER_SNAKE_CASE constant",
  RL_BURST: "an example rate-limit binding name in the kv skill",
  SAASALOY_E2E_BIN:
    "read by packages/cli/test/support/cli.ts, test code the token scan skips",
  TSCONFIG_ERROR: "an error code Node prints, not an env var",
};

/** Flags a page may name that belong to a tool outside the repo. */
export const OUTSIDE_FLAGS: Readonly<Record<string, string>> = {
  "--no-verify":
    "git commit and git push, which the reference tells a reader not to use",
  "--fix-suggestions": "oxlint's flag, which the instructions forbid",
  "--no-increment": "release-it's flag, used by the manual release recovery",
  "-c": "oxlint's config flag",
  "-f": "docker compose's file flag",
  "-g": "rimraf's glob flag",
  "--clear": "the Expo CLI's flag that clears the Metro cache",
  "-console":
    "the name suffix of a local provider module, such as email-console",
  "-memory": "the name suffix of a local provider module, such as kv-memory",
  "-foreground":
    "the suffix of a CSS custom property, such as --success-foreground",
};

/**
 * Modules, skills and commands a file may name that do not exist. Each entry needs a reason.
 */
export const OUTSIDE_NAMES: Readonly<Record<string, string>> = {
  billing: "the retired module the subscription skill's upgrade guide replaces",
  "billing-stripe":
    "the retired module the subscription skill's upgrade guide replaces",
  entitlements:
    "a retired module the subscription skill's upgrade guide replaces",
  rbac: "the retired module the teams and multitenant upgrade guides replace",
  shop: "the config skill's example of a module with a section",
  "saasaloy-dev-password": "the seed users' password, not a skill",
  "saasaloy migrate": "the storage skill says this command does not exist",
  "saasaloy update:": "an example issue title in the report skill",
  "saasaloy vX.Y.Z": "the release commit subject release-it writes",
  "saasaloy <command>": "a placeholder in the CLI's own usage line",
};

/** What a page may name: the CLI, the skills, the modules and the env vars. */
export interface Names {
  surface: CliSurface;
  skills: ReadonlySet<string>;
  modules: ReadonlySet<string>;
  /** Every env var and `--flag` the shipped code names. */
  tokens: ReadonlySet<string>;
}

const ENV_VAR = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
const MODULE_ARG = /^[a-z][a-z0-9-]*(?:@\S+)?$/;
const MODULE_PATH = /^modules\/([a-z][a-z0-9-]*)(?:\/|$)/;
const MODULE_COMMAND =
  /^(?:npx |pnpm dlx |pnpm exec )?saasaloy\s+(?:add|remove)\s+(.+)$/;

const CODE_FILE = /\.(?:ts|tsx|js|mjs|json|jsonc|ya?ml|astro|sh|css)$/;
const TOKEN = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b|(?<![\w-])--[a-z][a-z0-9-]*/g;

function scan(dir: string, tokens: Set<string>): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!["node_modules", "dist", "skills", ".astro"].includes(entry.name)) {
        scan(join(dir, entry.name), tokens);
      }
    } else if (
      CODE_FILE.test(entry.name) &&
      !/\.test\.tsx?$/.test(entry.name)
    ) {
      for (const match of readFileSync(join(dir, entry.name), "utf-8").matchAll(
        TOKEN
      )) {
        tokens.add(match[0]);
      }
    }
  }
}

/** The names the code defines, read from `root`. */
export function readNames(root: string): Names {
  const modules = new Set<string>();
  const tokens = new Set<string>();
  for (const name of readdirSync(join(root, "modules"))) {
    if (existsSync(join(root, "modules", name, "registry-item.json"))) {
      modules.add(name);
    }
  }
  for (const dir of [
    "packages/cli/src",
    "packages/cli/templates/base",
    "modules",
  ]) {
    scan(join(root, dir), tokens);
  }
  const skills = new Set(releaseSkills(root));
  const dev = join(root, ".agents", "skills");
  for (const name of existsSync(dev) ? readdirSync(dev) : []) {
    skills.add(name);
  }
  const surface = sourceCliSurface(root);
  // `saasaloy help` and `saasaloy version` answer like their flags (packages/cli/src/cli.ts).
  const commands = new Map([
    ...surface.commands,
    ["help", new Set<string>()],
    ["version", new Set<string>()],
  ]);
  return { surface: { ...surface, commands }, skills, modules, tokens };
}

/** True when the first quoted name of `problem` is in OUTSIDE_NAMES. */
function outsideName(problem: string): boolean {
  const name = /"([^"]+)"/.exec(problem)?.[1];
  return name !== undefined && name in OUTSIDE_NAMES;
}

function codeSpans(markdown: string): string[] {
  // A fenced block is a sample, so only the spans in running text count.
  const prose = markdown.replaceAll(/^(```|~~~)[\s\S]*?^\1.*$/gm, "");
  return [...prose.matchAll(/`([^`\n]+)`/g)].map((match) => match[1] ?? "");
}

/**
 * Why `markdown` names something that does not exist, one line each, without repeats;
 * empty when every name is real.
 */
export function nameProblems(markdown: string, names: Names): string[] {
  const problems = llmsSurfaceProblems(
    markdown.replaceAll(/^(```|~~~)[\s\S]*?^\1.*$/gm, ""),
    names.surface,
    names.skills
  ).filter((problem) => {
    // A placeholder such as `saasaloy-<name>` names no skill.
    if (/^the skill "[^"]*<[^"]*>"/.test(problem) || outsideName(problem)) {
      return false;
    }
    // A bare flag only has to exist somewhere in the shipped code, or belong to a named tool.
    const flag = /^the flag "(-[^"]+)" is not a flag of any command$/.exec(
      problem
    )?.[1];
    return (
      flag === undefined || !(names.tokens.has(flag) || flag in OUTSIDE_FLAGS)
    );
  });
  const report = (problem: string): void => {
    if (!problems.includes(problem) && !outsideName(problem)) {
      problems.push(problem);
    }
  };
  for (const span of codeSpans(markdown)) {
    if (ENV_VAR.test(span)) {
      if (!names.tokens.has(span) && !(span in OUTSIDE_ENV)) {
        report(`the env var "${span}" is in no shipped code`);
      }
      continue;
    }
    const path = MODULE_PATH.exec(span)?.[1];
    if (path !== undefined && !names.modules.has(path)) {
      report(`the module "${path}" is not in modules/`);
      continue;
    }
    const args = MODULE_COMMAND.exec(span)?.[1];
    for (const arg of args?.split(/\s+/) ?? []) {
      if (!MODULE_ARG.test(arg)) {
        continue;
      }
      const name = arg.split("@")[0] ?? arg;
      if (!names.modules.has(name)) {
        report(`the module "${name}" is not in modules/`);
      }
    }
  }
  return problems;
}

/** The problems of every hand-written wiki page, keyed by path; a page with none is left out. */
export function wikiProblems(root: string): Map<string, string[]> {
  const names = readNames(root);
  const found = new Map<string, string[]>();
  for (const page of handWritten(readWikimap(root))) {
    const file = `${WIKI_DIR}/${page.path}`;
    const problems = nameProblems(
      readFileSync(join(root, file), "utf-8"),
      names
    );
    if (problems.length > 0) {
      found.set(file, problems);
    }
  }
  return found;
}

/**
 * The agent instruction files the check reads, relative to the repo root. A trailing `/`
 * means every `.md` file below that folder, and `*` matches one path segment.
 */
export const INSTRUCTION_GLOBS: readonly string[] = [
  "AGENTS.md",
  "CONTRIBUTING.md",
  "llms.txt",
  ".agents/skills/",
  "packages/cli/templates/base/AGENTS.md",
  "packages/cli/templates/base/_agents/",
  "modules/*/skills/",
];

/**
 * Path prefixes a file may name that neither the repo nor a rendered project holds. Each
 * entry needs a reason. A prefix matches itself and every path below it.
 */
export const OUTSIDE_PATHS: Readonly<Record<string, string>> = {
  ".dev":
    "the git-ignored playground and scratch folder; `pnpm play:init` creates it",
  "docs/status": "git-ignored statuskit snapshots",
  "apps/mobile/android":
    "`expo prebuild` writes it in a project with the mobile module; git-ignored",
  "apps/mobile/ios":
    "`expo prebuild` writes it in a project with the mobile module; git-ignored",
  ".saasaloy": "the CLI writes its manifest and journal there in a project",
  ".claude/skills":
    "the CLI links each `.agents/skills/<name>` there in a project (lib/skill-links.ts)",
  node_modules: "installed, never checked in",
  "packages/cli/dist": "the CLI build output",
  "packages/cli/README.md": "git-ignored; `pnpm readme:cli` writes it for npm",
  "packages/db/migrations":
    "drizzle-kit writes it on the first `pnpm db:generate`",
  "packages/e2e/logs": "the e2e suite writes the api's log there at run time",
  "docs/release": "a project's release flow writes its walkthroughs there",
  "packages/billing":
    "the workspace of the retired billing module, which the subscription upgrade guide removes",
  "packages/ui/src/assets/brand-mark.svg":
    "the old logo path the shell skill's upgrade steps move from",
  "apps/web/src/pages/notes": "the cms skill's example of a renamed blog route",
  "packages/payment/src/listeners":
    "the payment skill's example folder for a listener the owner writes",
};

/** What a path span may resolve to. */
export interface Paths {
  /** Every file and folder in the repo, POSIX and relative to the root. */
  repo: ReadonlySet<string>;
  /** Every file a rendered project may hold, and every folder above one. */
  project: ReadonlySet<string>;
  /** Alias to project folder, such as `@db` to `packages/db/src`. */
  aliases: ReadonlyMap<string, string>;
  /** The first segments a checked span must start with. */
  roots: ReadonlySet<string>;
}

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  ".turbo",
  ".astro",
  ".dev",
]);

function walk(root: string, rel: string, into: Set<string>): void {
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) {
      continue;
    }
    const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
    into.add(path);
    if (entry.isDirectory()) {
      walk(root, path, into);
    }
  }
}

function addWithParents(path: string, into: Set<string>): void {
  const parts = path.split("/").filter((part) => part !== "" && part !== ".");
  for (let end = 1; end <= parts.length; end++) {
    into.add(parts.slice(0, end).join("/"));
  }
}

interface Descriptor {
  name: string;
  files?: { target: string }[];
  scaffolds?: {
    workspace: string;
    aliases?: Record<string, string>;
    files?: { target: string }[];
  }[];
  tables?: { file: string }[];
  agent?: { skills?: string[] };
}

function resolveAlias(
  aliases: ReadonlyMap<string, string>,
  target: string
): string | undefined {
  if (!target.startsWith("@")) {
    return target;
  }
  const slash = target.indexOf("/");
  const base = aliases.get(slash === -1 ? target : target.slice(0, slash));
  if (base === undefined) {
    return undefined;
  }
  const rest = slash === -1 ? "" : target.slice(slash + 1);
  // `@root` is recorded as ".", which names the project root itself.
  return base === "." || base === ""
    ? rest
    : `${base.replace(/\/$/, "")}/${rest}`;
}

/** The paths the repo holds and a rendered project may hold, read from `root`. */
export function readPaths(root: string): Paths {
  const repo = new Set<string>();
  walk(root, "", repo);
  const base = "packages/cli/templates/base";
  const project = new Set<string>();
  const baseFiles = new Set<string>();
  walk(join(root, base), "", baseFiles);
  for (const file of baseFiles) {
    // The CLI renames a leading `_` to `.` in every segment (lib/scaffold.ts, renderedName).
    addWithParents(
      file
        .split("/")
        .map((part) => (part.startsWith("_") ? `.${part.slice(1)}` : part))
        .join("/"),
      project
    );
  }
  const aliases = new Map<string, string>(
    Object.entries(
      (
        JSON.parse(
          readFileSync(join(root, base, "saasaloy.json"), "utf-8")
        ) as {
          aliases: Record<string, string>;
        }
      ).aliases
    )
  );
  const descriptors: Descriptor[] = [];
  for (const name of readdirSync(join(root, "modules"))) {
    const file = join(root, "modules", name, "registry-item.json");
    if (existsSync(file)) {
      const descriptor = JSON.parse(readFileSync(file, "utf-8")) as Descriptor;
      descriptors.push(descriptor);
      for (const scaffold of descriptor.scaffolds ?? []) {
        for (const [alias, path] of Object.entries(scaffold.aliases ?? {})) {
          aliases.set(alias, path);
        }
      }
    }
  }
  const declaration = JSON.parse(
    readFileSync(join(root, base, "_saasaloy-base.json"), "utf-8")
  ) as { tables?: { file: string }[] };
  const targets = (declaration.tables ?? []).map((table) => table.file);
  for (const descriptor of descriptors) {
    for (const scaffold of descriptor.scaffolds ?? []) {
      addWithParents(scaffold.workspace, project);
      for (const file of scaffold.files ?? []) {
        targets.push(`${scaffold.workspace}/${file.target}`);
      }
    }
    targets.push(
      ...(descriptor.files ?? []).map((file) => file.target),
      ...(descriptor.tables ?? []).map((table) => table.file)
    );
    for (const skill of descriptor.agent?.skills ?? []) {
      const dir = join(root, "modules", descriptor.name, skill);
      const files = new Set<string>();
      if (existsSync(dir)) {
        walk(dir, "", files);
      }
      const folder = skill.split("/").at(-1) ?? skill;
      addWithParents(`.agents/skills/${folder}`, project);
      for (const file of files) {
        addWithParents(`.agents/skills/${folder}/${file}`, project);
      }
    }
  }
  for (const target of targets) {
    const resolved = resolveAlias(aliases, target);
    if (resolved !== undefined) {
      addWithParents(resolved, project);
    }
  }
  const roots = new Set<string>();
  for (const path of [...repo, ...project]) {
    roots.add(path.split("/")[0] ?? path);
  }
  return { repo, project, aliases, roots };
}

// A span with any of these is a sample, a placeholder or a command, not one path.
const NOT_A_PATH = /[\s<>{}$|=,;:"'()[\]…]|\.\.\.|^-|^\/|^~|\/\//;

function known(path: string, paths: Paths): boolean {
  return (
    path === "" ||
    paths.repo.has(path) ||
    paths.project.has(path) ||
    Object.keys(OUTSIDE_PATHS).some(
      (prefix) => path === prefix || path.startsWith(`${prefix}/`)
    )
  );
}

function resolves(
  path: string,
  alias: boolean,
  folder: boolean,
  paths: Paths
): boolean {
  if (known(path, paths)) {
    return true;
  }
  const slash = path.lastIndexOf("/");
  const name = path.slice(slash + 1);
  const parent = slash === -1 ? "" : path.slice(0, slash);
  // An alias span is an import specifier, so it may leave the extension out.
  if (
    alias &&
    [".ts", ".tsx", "/index.ts"].some((ext) => known(`${path}${ext}`, paths))
  ) {
    return true;
  }
  // `pnpm env:setup` writes every `.env` file, and git ignores them.
  if (name.startsWith(".env")) {
    return true;
  }
  // A file the owner adds, such as `apps/api/src/routes/books.ts`, is fine in a project
  // folder that exists. A folder must exist itself, which is what catches a moved folder.
  return !folder && /\.[a-z]+$/.test(name) && paths.project.has(parent);
}

/**
 * Why `markdown` names a repo or project path that does not exist, one line each, without
 * repeats. A span counts as a path when it holds a `/` and starts with a top-level folder of
 * the repo or of a rendered project, or with a known alias. It resolves when the repo holds
 * it, when a rendered project holds it, or when it falls under OUTSIDE_PATHS. A `*` segment
 * and everything after it is dropped, so `modules/*\/files/**` checks `modules`.
 */
export function pathProblems(markdown: string, paths: Paths): string[] {
  const problems: string[] = [];
  for (const raw of codeSpans(markdown)) {
    const span = raw.replace(/#.*$/, "");
    if (!span.includes("/") || NOT_A_PATH.test(span)) {
      continue;
    }
    const first = span.split("/")[0] ?? "";
    let path: string | undefined = span;
    if (first.startsWith("@")) {
      if (!paths.aliases.has(first)) {
        // An npm package or an import specifier, such as `@repo/config/define`.
        continue;
      }
      path = resolveAlias(paths.aliases, span);
    } else if (!paths.roots.has(first)) {
      continue;
    }
    const parts = (path ?? "").split("/").filter((part) => part !== "");
    const wild = parts.findIndex((part) => part.includes("*"));
    const key = (wild === -1 ? parts : parts.slice(0, wild)).join("/");
    if (resolves(key, first.startsWith("@"), span.endsWith("/"), paths)) {
      continue;
    }
    const problem = `the path "${raw}" is in neither the repo nor a rendered project`;
    if (!problems.includes(problem)) {
      problems.push(problem);
    }
  }
  return problems;
}

/** The instruction files INSTRUCTION_GLOBS names, relative to `root`, sorted. */
export function instructionFiles(root: string): string[] {
  const files: string[] = [];
  const expand = (segments: string[], rel: string): void => {
    const [head, ...rest] = segments;
    if (head === undefined) {
      return;
    }
    if (head === "*") {
      for (const entry of readdirSync(join(root, rel), {
        withFileTypes: true,
      })) {
        if (entry.isDirectory()) {
          expand(rest, rel === "" ? entry.name : `${rel}/${entry.name}`);
        }
      }
      return;
    }
    const path = rel === "" ? head : `${rel}/${head}`;
    if (rest.length > 0) {
      if (existsSync(join(root, path))) {
        expand(rest, path);
      }
    } else if (head === "") {
      const found = new Set<string>();
      walk(join(root, rel), "", found);
      files.push(
        ...[...found]
          .filter((file) => file.endsWith(".md"))
          .map((file) => `${rel}/${file}`)
      );
    } else if (existsSync(join(root, path))) {
      files.push(path);
    }
  };
  for (const glob of INSTRUCTION_GLOBS) {
    expand(glob.split("/"), "");
  }
  return files.toSorted();
}

/** The problems of every agent instruction file, keyed by path; a file with none is left out. */
export function instructionProblems(root: string): Map<string, string[]> {
  const shipped = readNames(root);
  // The repo's own instructions also name the maintainer tooling's flags and env vars.
  const tokens = new Set(shipped.tokens);
  for (const dir of ["scripts", ".github", "apps/web"]) {
    scan(join(root, dir), tokens);
  }
  const names: Names = { ...shipped, tokens };
  const paths = readPaths(root);
  const found = new Map<string, string[]>();
  for (const file of instructionFiles(root)) {
    const text = readFileSync(join(root, file), "utf-8");
    const problems = [
      ...nameProblems(text, names),
      ...pathProblems(text, paths),
    ];
    if (problems.length > 0) {
      found.set(file, problems);
    }
  }
  return found;
}

if (import.meta.main) {
  const root = join(import.meta.dirname, "..");
  const found = new Map([...wikiProblems(root), ...instructionProblems(root)]);
  for (const [file, problems] of found) {
    console.error(`${file}\n${problems.map((p) => `  ${p}`).join("\n")}`);
  }
  process.exitCode = found.size === 0 ? 0 : 1;
}
