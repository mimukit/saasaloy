import { expect, test } from "@playwright/test";

import { expectAccessible } from "../lib/axe.ts";
import { uniqueEmail } from "../lib/fixtures.ts";
import { URLS } from "../lib/project.ts";
import { PASSWORD } from "../lib/session.ts";

// An account's session from end to end on `apps/app`: sign up, sign out, a wrong password,
// and a sign-in that survives a reload. Each step goes through the real screen, so it covers
// the form, the Better Auth call, the cookie and the root guard together.
test.describe("auth session", { tag: ["@auth", "@app"] }, () => {
  test("a new account signs up, signs out and signs in again", async ({
    page,
  }) => {
    const email = uniqueEmail("session");

    await page.goto(`${URLS.app}/sign-up`);
    await page.getByLabel("Name").fill("E2E Session");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    const menu = page.getByRole("button", { name: "Account menu" });
    await expect(menu).toBeVisible();

    await menu.click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(new RegExp(`^${URLS.app}/sign-in`));

    // The cookie is gone, not only the screen: a guarded page sends the visitor back.
    await page.goto(`${URLS.app}/profile`);
    await expect(page).toHaveURL(new RegExp(`^${URLS.app}/sign-in`));
    await expectAccessible(page);

    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill("not-the-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toContainText(/\S/);
    await expect(page).toHaveURL(new RegExp(`^${URLS.app}/sign-in`));

    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    // Back on the page the guard interrupted.
    await expect(page).toHaveURL(`${URLS.app}/profile`);
    await page.reload();
    await expect(menu).toBeVisible();
    await expect(page).toHaveURL(`${URLS.app}/profile`);
  });
});
