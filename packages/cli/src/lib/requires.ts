import type { Graph } from "./resolve.js";
import type { SaasaloyConfig } from "./schema.js";
import { requestedArgv, requestedLabel, subjectOf } from "./requested.js";
import type { RequestedInput } from "./requested.js";

// `requiresOneOf` enforcement for `saasaloy add` — the deterministic core, kept out of
// commands/add.ts so it can be unit-tested, mirroring conflicts.ts.
//
// `dependsOn` says "install this too". `conflictsWith` says "refuse this beside me".
// Neither can say "pick one of these", which is what a capability split across mutually
// exclusive drivers needs: `database` scaffolds `packages/db` and declares the `./client`
// export, but the file behind that export ships in a driver, today `database-postgres`.
// Installing the core alone leaves a project whose `@repo/db/client` import resolves to
// nothing, and nothing said so at `add` time (#98, ADR 0026's amendment).
//
// So the descriptor gains `requiresOneOf`: a list of modules, exactly one of which has to
// be present. "Present" means installed already, or arriving in this same resolved graph —
// a driver pulled in by `auth`'s `dependsOn` satisfies the core's requirement without the
// user naming it.
//
// The check reports; it never resolves. `add` settles only a list with one option
// (`singleOptions`, plan 0119): there is no choice to make, so it adds that option and says
// so. A list of two or more refuses, or becomes a prompt on an interactive terminal.
// `--with <module>` answers the choice on the command line. `update` and `render()` never
// settle one, so `update` cannot install a module the owner did not ask for.

export interface MissingRequirement {
  /** The module whose descriptor declared `requiresOneOf`. */
  declaredBy: string;
  /** The candidates, exactly one of which has to be installed. Descriptor order. */
  options: string[];
}

export interface DetectMissingRequirementsArgs {
  /** The resolved `dependsOn` graph for this run — descriptors included. */
  graph: Graph;
  config: SaasaloyConfig;
}

/**
 * Every module in the graph whose `requiresOneOf` list nothing satisfies, in topological
 * order. Empty means the run may proceed.
 */
export function detectMissingRequirements(
  args: DetectMissingRequirementsArgs
): MissingRequirement[] {
  const { graph, config } = args;
  const installed = new Set(config.installed);
  const missing: MissingRequirement[] = [];

  // `graph.order` rather than `graph.modules`, so a prerequisite is reported before the
  // module that dragged it in — the order the user would install them in.
  for (const name of graph.order) {
    const options = graph.modules.get(name)?.item.requiresOneOf ?? [];
    // An empty list is "no requirement", not "nothing can satisfy me". An author who
    // writes `"requiresOneOf": []` gets a no-op rather than a module nobody can add.
    if (options.length === 0) {
      continue;
    }
    const satisfied = options.some(
      (option) => graph.modules.has(option) || installed.has(option)
    );
    if (!satisfied) {
      missing.push({ declaredBy: name, options: [...options] });
    }
  }

  return missing;
}

/** A requirement `add` settles itself: the one option of a one-option list. */
export interface SingleOption {
  declaredBy: string;
  option: string;
}

/**
 * The unmet requirements whose list has exactly one option, each with that option, in the
 * order given. An option two requirements share is named once, by the first. A list of two
 * or more is a choice, so it is not here: the caller still refuses or prompts for it.
 */
export function singleOptions(
  unmet: readonly Pick<MissingRequirement, "declaredBy" | "options">[]
): SingleOption[] {
  const seen = new Set<string>();
  const found: SingleOption[] = [];
  for (const { declaredBy, options } of unmet) {
    const [option] = options;
    if (options.length !== 1 || option === undefined || seen.has(option)) {
      continue;
    }
    seen.add(option);
    found.push({ declaredBy, option });
  }
  return found;
}

/** The line `add` prints for a requirement it settled. */
export function formatSingleOption({
  declaredBy,
  option,
}: SingleOption): string {
  return `${declaredBy} needs ${option}; adding it.`;
}

/** A descriptor cycle could add a one-option module forever; no real chain is this deep. */
const MAX_SETTLE_ROUNDS = 8;

export interface SettleRequirementsArgs {
  /** The lock's `requested` list plus the named modules, before any `--with`. */
  requested: readonly string[];
  /** `--with <module>`, in command-line order. */
  with: readonly string[];
  /** The unmet requirements of the closure of a `requested` list. */
  unmetOf: (requested: readonly string[]) => Promise<MissingRequirement[]>;
  /** One prompt for one choice; `undefined` when the user cancels it. */
  ask: (requirement: MissingRequirement) => Promise<string | undefined>;
  /** False with no terminal, under `--yes` and under `--json`: a choice refuses (ADR 0046). */
  canAsk: boolean;
  /** Told each requirement settled with its one option, as it is settled. */
  onSingle?: (single: SingleOption) => void;
}

export type SettledRequirements =
  | { kind: "settled"; requested: string[] }
  | { kind: "unanswered-with"; names: string[] }
  | { kind: "unmet"; unmet: MissingRequirement[] }
  | { kind: "cancelled" };

/**
 * `add`'s `requiresOneOf` rule: `--with` answers a choice first, a one-option list is added
 * with no question (plan 0119), a terminal gets one prompt per remaining choice, and
 * anything else refuses. `--yes` never picks an option of a list of two or more.
 */
export async function settleRequirements(
  args: SettleRequirementsArgs
): Promise<SettledRequirements> {
  const { unmetOf, ask, canAsk, onSingle } = args;
  const requested = [...args.requested];
  let unmet = await unmetOf(requested);

  // A `--with` module can answer a choice that only an earlier `--with` brings in.
  const pending = new Set(args.with);
  for (let progressed = true; pending.size > 0 && progressed;) {
    progressed = false;
    for (const name of pending) {
      if (!unmet.some((requirement) => requirement.options.includes(name))) {
        continue;
      }
      requested.push(name);
      pending.delete(name);
      unmet = await unmetOf(requested);
      progressed = true;
    }
  }
  if (pending.size > 0) {
    return { kind: "unanswered-with", names: [...pending] };
  }

  // A module a one-option list adds can declare a one-option list of its own.
  const settleSingles = async (): Promise<void> => {
    for (let round = 0; round < MAX_SETTLE_ROUNDS; round++) {
      const singles = singleOptions(unmet);
      if (singles.length === 0) {
        return;
      }
      for (const single of singles) {
        onSingle?.(single);
        requested.push(single.option);
      }
      unmet = await unmetOf(requested);
    }
  };
  await settleSingles();
  if (unmet.length > 0 && !canAsk) {
    return { kind: "unmet", unmet };
  }

  for (let round = 0; round < MAX_SETTLE_ROUNDS; round++) {
    const [requirement] = unmet;
    if (requirement === undefined) {
      break;
    }
    const picked = await ask(requirement);
    if (picked === undefined) {
      return { kind: "cancelled" };
    }
    requested.push(picked);
    unmet = await unmetOf(requested);
    await settleSingles();
  }
  return unmet.length > 0
    ? { kind: "unmet", unmet }
    : { kind: "settled", requested };
}

// One unmet requirement as a sentence. `requested` is what the user typed, so a
// requirement raised by a transitive prerequisite says so rather than naming a module the
// user never mentioned — same shape as conflicts.ts's `describe`.
function describe(
  missing: MissingRequirement,
  requested: RequestedInput
): string {
  const { declaredBy, options } = missing;
  const subject = subjectOf(declaredBy, requested);
  const first = options[0];
  const suggestion = first
    ? ` Re-run as \`saasaloy add ${requestedArgv(requested)} --with ${first}\`, or pick another from that list.`
    : "";
  return `${subject} needs one of: ${options.join(", ")}, and none is installed.${suggestion}`;
}

/** The refusal `add` prints. One line per unmet requirement, under a heading. */
export function formatMissingRequirements(
  missing: MissingRequirement[],
  requested: RequestedInput
): string {
  const heading = `Cannot add ${requestedLabel(requested)} — unmet requirement${missing.length > 1 ? "s" : ""}:`;
  return [heading, ...missing.map((m) => `  ${describe(m, requested)}`)].join(
    "\n"
  );
}

/**
 * The refusal `update` prints when a module's new version declares a `requiresOneOf`
 * nothing installed or arriving meets (#229). A module split is the case: the new core
 * stops listing the files its owner now ships, and the updater would delete every
 * unchanged one before the project had picked an owner. Each option is named as the
 * command that settles it, since the user has to choose one and run it before updating.
 */
export function formatUpdateRequirements(
  missing: MissingRequirement[]
): string {
  const lines = [
    `Cannot update — unmet requirement${missing.length > 1 ? "s" : ""}:`,
  ];
  for (const { declaredBy, options } of missing) {
    lines.push(
      `  ${declaredBy} now needs one of: ${options.join(", ")}, and none is installed. Run one of:`,
      ...options.map((option) => `    saasaloy add ${option}`)
    );
  }
  lines.push("Then run `saasaloy update` again. Nothing was changed.");
  return lines.join("\n");
}

/**
 * The refusal for a `--with` module that answers no unmet requirement (#223): it is
 * already installed or already in the graph, it is no option of any requirement, or an
 * earlier `--with` already answered the same choice. Installing it anyway would turn a
 * driver pick into a second, silent `add`.
 */
export function formatUnansweredWith(
  names: string[],
  requested: RequestedInput
): string {
  const flags = names.map((name) => `--with ${name}`).join(", ");
  const verb = names.length === 1 ? "answers" : "answer";
  return (
    `Cannot add ${requestedLabel(requested)} — ${flags} ${verb} no unmet requirement. ` +
    `\`--with\` picks one option of a \`requiresOneOf\` list; add any other module with its own \`saasaloy add\`.`
  );
}
