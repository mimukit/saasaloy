import {
  LEGACY_TABLE_KINDS,
  legacyTableKind,
  normalizeRetiredKeys,
} from "./retired-keys.js";
import type { RegistryItem } from "./schema.js";
import { validateRegistryItem } from "./schema.js";

// The one read that turns a parsed `registry-item.json` into a checked descriptor, so
// `add` and `doctor` give the same verdict on the same file.

export interface ReadDescriptorOptions {
  /** The module folder the descriptor sits in; its `name` must match. */
  module: string;
  /**
   * The read is at a ref that is not the running CLI's own, so a retired key or table
   * patch kind is translated before the schema check (`lib/retired-keys.ts`). Absent,
   * the descriptor is refused for one.
   */
  atOldRef?: boolean;
}

export type DescriptorRead =
  | { item: RegistryItem; errors?: undefined; retiredKinds?: undefined }
  | {
      item?: undefined;
      /** One line each, `<where>: <message>`, the shape `lib/schema.ts` prints. */
      errors: string[];
      /** The retired table patch kinds the descriptor still names, in patch order. */
      retiredKinds: string[];
    };

interface RetiredPatch {
  where: string;
  kind: string;
}

function retiredPatches(raw: unknown): RetiredPatch[] {
  const patches = (raw as { patches?: unknown } | null)?.patches;
  if (!Array.isArray(patches)) {
    return [];
  }
  return patches.flatMap((patch: unknown, index) => {
    const kind = legacyTableKind(patch);
    return kind === undefined ? [] : [{ kind, where: `/patches/${index}` }];
  });
}

/** Translate, validate and name-check one raw descriptor. The input is never changed. */
export async function readDescriptor(
  raw: unknown,
  options: ReadDescriptorOptions
): Promise<DescriptorRead> {
  const { module } = options;
  const prepared = options.atOldRef === true ? normalizeRetiredKeys(raw) : raw;

  const retired = retiredPatches(prepared);
  const errors = retired.map(
    ({ kind, where }) =>
      `${where}/kind: "${kind}" is a retired patch kind — write it as an \`entries\` row into a "${String(LEGACY_TABLE_KINDS.get(kind))}" table, the shape that replaced it (plan 0116)`
  );

  // The schema refuses a retired kind too, with an enum list that does not say what
  // replaced it, so its errors under a patch already named above are left out.
  const covered = (error: string): boolean =>
    retired.some(
      ({ where }) =>
        error.startsWith(`${where}:`) || error.startsWith(`${where}/`)
    );
  const schema = await validateRegistryItem(prepared);
  errors.push(...schema.errors.filter((error) => !covered(error)));

  const name = (prepared as { name?: unknown } | null)?.name;
  if (typeof name === "string" && name !== module) {
    errors.push(
      `/name: declares name "${name}" — the folder and the descriptor name must match`
    );
  }

  return errors.length > 0
    ? { errors, retiredKinds: retired.map(({ kind }) => kind) }
    : { item: prepared as RegistryItem };
}
