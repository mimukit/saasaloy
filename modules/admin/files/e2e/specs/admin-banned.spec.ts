import { expect, test } from "@playwright/test";

import { adminAuth } from "../../ui/src/content/admin-auth.ts";
import { expectAccessible } from "../lib/axe.ts";
import { SEED_ADMIN, URLS } from "../lib/project.ts";

// The admin sign-in screen's own words for a banned account. The seed bans no admin, so the
// api's answer is a stand-in here; the auth module's route test proves when the real api
// sends it, and that a wrong password never gets it.
test.describe("banned admin", { tag: ["@admin", "@auth"] }, () => {
  test("reads how to get access back", async ({ page }) => {
    await page.route("**/admin/auth/sign-in/email", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            headers: {
              "access-control-allow-credentials": "true",
              "access-control-allow-origin": URLS.admin,
            },
            json: { code: "BANNED_USER", message: "Contact support." },
            status: 403,
          })
        : route.continue()
    );
    await page.goto(`${URLS.admin}/login`);
    await page.getByLabel("Email").fill(SEED_ADMIN.email);
    await page.getByLabel("Password").fill(SEED_ADMIN.password);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page.getByText(adminAuth.errors.banned)).toBeVisible();
    await expect(page.getByText("Contact support.")).toBeHidden();
    await expectAccessible(page);
  });
});
