// The page script renames each theme toggle before an island around it hydrates, so the
// `aria-label` in the page never equals the one React renders. Without the opt-out, React
// logs a hydration mismatch on every page with the navbar (#389).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

it("the theme toggle opts out of the hydration warning", () => {
  const source = readFileSync(
    new URL(
      "../packages/cli/templates/base/packages/ui/src/blocks/theme-toggle.tsx",
      import.meta.url
    ),
    "utf-8"
  );
  assert.match(source, /^\s*suppressHydrationWarning$/m);
});
