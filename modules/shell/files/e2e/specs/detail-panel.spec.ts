import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { expectAccessible } from "../lib/axe.ts";
import { SEED_ADMIN, SEED_MEMBER, URLS } from "../lib/project.ts";

// The docked detail panel of the shell's PageLayout, on admin's users and members screens:
// how it enters and leaves, and which clicks in the page close it. Only a real browser runs
// CSS transitions and hit-tests a click, so no unit test can cover this.

/** Longer than the steps between two checks here, so an exit is still running when read. */
const SLOW_MS = 3000;

function dock(page: Page): Locator {
  return page.locator("aside").filter({
    has: page.locator('button[aria-label^="Close "]'),
  });
}

function row(page: Page, email: string): Locator {
  return page.locator("tbody tr").filter({ hasText: email });
}

function pageHeading(page: Page): Locator {
  return page.getByRole("heading", { name: "Users", exact: true });
}

/** Click the row's email cell, which is not the button in its first cell. */
async function openRow(page: Page, email: string): Promise<void> {
  await row(page, email).getByText(email).click();
  await expect(dock(page)).toContainText(email);
}

/** Click the empty space of the list, under the last row. */
async function clickBelowRows(page: Page): Promise<void> {
  const list = await page
    .locator('[data-slot="table-container"]')
    .boundingBox();
  const last = await page.locator("tbody tr").last().boundingBox();
  if (list === null || last === null) {
    throw new Error("The users table is not visible.");
  }
  const y = list.y + list.height - 10;
  expect(y, "the rows leave no empty space").toBeGreaterThan(
    last.y + last.height
  );
  await page.mouse.click(list.x + list.width / 2, y);
}

/** Stretch the panel's transitions, so a check can act while one runs. */
async function slowTransitions(page: Page): Promise<void> {
  await page.addStyleTag({
    content: `aside { transition-duration: ${SLOW_MS}ms !important; }`,
  });
}

/** The CSS properties that transition on the panel now. */
async function transitioning(page: Page): Promise<string[]> {
  return dock(page).evaluate((aside) =>
    aside
      .getAnimations()
      .map((animation) => (animation as CSSTransition).transitionProperty)
      .toSorted()
  );
}

test.describe("docked detail panel", { tag: ["@admin", "@auth"] }, () => {
  // Tall, so a project that seeds more users still has empty space under the last row.
  test.use({ viewport: { width: 1280, height: 1600 } });

  test.beforeEach(async ({ page }) => {
    await page.goto(`${URLS.admin}/login`);
    await page.getByLabel("Email").fill(SEED_ADMIN.email);
    await page.getByLabel("Password").fill(SEED_ADMIN.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(`${URLS.admin}/`);
    await page.goto(`${URLS.admin}/users`);
    await expect(row(page, SEED_MEMBER.email)).toBeVisible();
  });

  test("a click on empty list space or the page header closes the panel", async ({
    page,
  }) => {
    await openRow(page, SEED_MEMBER.email);
    await clickBelowRows(page);
    await expect(dock(page)).toHaveCount(0);

    await openRow(page, SEED_MEMBER.email);
    await pageHeading(page).click();
    await expect(dock(page)).toHaveCount(0);
  });

  test("a click on the empty state closes the panel", async ({ page }) => {
    // The members screen, because its search can empty the list under an open panel.
    await page.goto(`${URLS.admin}/members`);
    await openRow(page, SEED_ADMIN.email);
    await page
      .getByRole("searchbox", { name: "Search name or email" })
      .fill("no member has this name");
    await expect(dock(page)).toContainText(SEED_ADMIN.email);
    await page.getByText("No members match").click();
    await expect(dock(page)).toHaveCount(0);
  });

  test("another row switches the panel, and a control keeps it", async ({
    page,
  }) => {
    await openRow(page, SEED_MEMBER.email);
    await expectAccessible(page);
    await openRow(page, SEED_ADMIN.email);
    await row(page, SEED_MEMBER.email).getByRole("button").first().click();
    await expect(dock(page)).toContainText(SEED_MEMBER.email);

    await page.getByRole("columnheader").getByRole("button").first().click();
    await page
      .getByRole("group", { name: "Filter users by role" })
      .getByRole("button")
      .first()
      .click();
    await expect(dock(page)).toContainText(SEED_MEMBER.email);
    await expect(dock(page)).not.toHaveAttribute("data-closing");
  });

  test("a drag that selects text in the list keeps the panel", async ({
    page,
  }) => {
    await openRow(page, SEED_MEMBER.email);
    const box = await pageHeading(page).boundingBox();
    if (box === null) {
      throw new Error("The page heading is not visible.");
    }
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + 1, y);
    await page.mouse.down();
    await page.mouse.move(box.x + 30, y, { steps: 5 });
    await page.mouse.up();
    expect(
      await page.evaluate(() => window.getSelection()?.toString())
    ).not.toBe("");
    await expect(dock(page)).not.toHaveAttribute("data-closing");
  });

  test("a click in a portal keeps the panel", async ({ page }) => {
    await openRow(page, SEED_MEMBER.email);
    // A node on the body, over the list: where every menu, dialog and toast renders.
    await page.evaluate(() => {
      const popup = document.createElement("div");
      popup.id = "portal-stand-in";
      popup.textContent = "Popup";
      popup.style.cssText =
        "position:fixed;top:200px;left:400px;width:120px;height:60px;z-index:999";
      document.body.append(popup);
    });
    await page.locator("#portal-stand-in").click();
    await expect(dock(page)).toBeVisible();
    await expect(dock(page)).not.toHaveAttribute("data-closing");
  });

  test("the panel transitions in, and stays inert until it has left", async ({
    page,
  }) => {
    await slowTransitions(page);
    await openRow(page, SEED_MEMBER.email);
    expect(await transitioning(page)).toEqual(["opacity", "translate"]);
    // The slide starts past the right edge, and nothing around it may scroll sideways.
    expect(
      await dock(page).evaluate((aside) => {
        const widened: string[] = [];
        for (
          let parent = aside.parentElement;
          parent !== null;
          parent = parent.parentElement
        ) {
          if (
            parent.scrollWidth > parent.clientWidth &&
            getComputedStyle(parent).overflowX === "auto"
          ) {
            widened.push(parent.className);
          }
        }
        return widened;
      })
    ).toEqual([]);
    await dock(page).evaluate((aside) => {
      for (const animation of aside.getAnimations()) {
        animation.finish();
      }
    });

    await dock(page).locator('button[aria-label^="Close "]').click();
    await expect(dock(page)).toHaveAttribute("data-closing", "");
    await expect(dock(page)).toHaveAttribute("inert", "");
    await expect(dock(page)).toContainText(SEED_MEMBER.email);
    expect(await transitioning(page)).toEqual(["opacity", "translate"]);
    await expect(dock(page)).toHaveCount(0);
  });

  test("a reopen during the exit keeps the panel", async ({ page }) => {
    await openRow(page, SEED_MEMBER.email);
    await slowTransitions(page);
    await clickBelowRows(page);
    await expect(dock(page)).toHaveAttribute("data-closing", "");
    await openRow(page, SEED_ADMIN.email);
    await expect(dock(page)).not.toHaveAttribute("data-closing");
    await expect(dock(page)).not.toHaveAttribute("inert");
    // Past the end of the exit that the reopen cancelled.
    await page.waitForTimeout(SLOW_MS + 500);
    await expect(dock(page)).toContainText(SEED_ADMIN.email);
    await expect(dock(page)).toHaveCSS("opacity", "1");
  });

  test("reduced motion fades the panel and does not slide it", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await slowTransitions(page);
    await openRow(page, SEED_MEMBER.email);
    expect(await transitioning(page)).toEqual(["opacity"]);
    await clickBelowRows(page);
    await expect(dock(page)).toHaveAttribute("data-closing", "");
    await expect(dock(page)).toHaveCount(0);
  });
});
