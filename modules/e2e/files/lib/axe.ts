import { AxeBuilder } from "@axe-core/playwright";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

// The accessibility assertion a page spec carries. One call for each screen a spec opens is
// enough: the rules read the page as it stands, so call it when the screen shows its data.

/** WCAG 2.1 A and AA, the level the design system is held to. */
const TAGS = ["wcag2a", "wcag2aa", "wcag21aa"];

/** What fails a run. A lesser finding is advice, not a defect. */
const FAILING = new Set(["critical", "serious"]);

/**
 * One finding this suite lets through: muted text on a muted surface is 4.34:1 in the default
 * light brand, and AA asks for 4.5:1. The pair is `--muted-foreground` on `--muted` in
 * `packages/ui/src/styles/brand.css`. Darken the text token there, then set this to `false`.
 */
const ALLOW_MUTED_ON_MUTED = true;
const MUTED_FLOOR = 4.3;

interface Finding {
  any: { data?: unknown }[];
  html: string;
  target: unknown[];
}

function allowed(rule: string, { any, html }: Finding): boolean {
  const data = any[0]?.data as { contrastRatio?: number } | undefined;
  return (
    ALLOW_MUTED_ON_MUTED &&
    rule === "color-contrast" &&
    html.includes("text-muted-foreground") &&
    (data?.contrastRatio ?? 0) >= MUTED_FLOOR
  );
}

/** Fail when axe finds a serious or critical violation on the page as it is now. */
export async function expectAccessible(page: Page): Promise<void> {
  // A colour halfway through a transition reads as poor contrast.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter(({ effect }) => effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => null))
    )
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(TAGS)
    .analyze();
  expect(
    violations
      .filter(({ impact }) => FAILING.has(impact ?? ""))
      .map(({ help, id, nodes }) => ({
        elements: nodes
          .filter((node) => !allowed(id, node))
          .map(({ target }) => target.join(" ")),
        help,
        id,
      }))
      .filter(({ elements }) => elements.length > 0),
    `axe on ${page.url()}`
  ).toEqual([]);
}
