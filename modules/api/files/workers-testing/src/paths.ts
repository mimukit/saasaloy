/// <reference types="node" />
import { fileURLToPath } from "node:url";

// Where the project's files are. Kept apart from `index.ts`, so a repository that holds these
// files in another layout can replace this one file.

/** The api Worker's config, whose compatibility date and flags the tests run with. */
export const API_CONFIG = fileURLToPath(
  new URL("../../../apps/api/wrangler.jsonc", import.meta.url)
);

/** The file on disk that a `new URL("./provider.ts", import.meta.url)` names. */
export function projectFile(url: URL): string {
  return fileURLToPath(url);
}
