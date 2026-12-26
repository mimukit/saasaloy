import { expect, test } from "@playwright/test";

import { expectAccessible } from "../lib/axe.ts";
import { uniqueEmail } from "../lib/fixtures.ts";
import { URLS } from "../lib/project.ts";
import { PASSWORD } from "../lib/session.ts";

// A key's whole life: a user makes it on `apps/app`, a script calls the api with it, and the
// api refuses it once the user revokes it. The call is `GET /files`, a route that takes a key
// and asks for a scope. `API_KEY_SCOPES` ships empty, so a new key holds none: the api answers
// 403 to a key it knows and 401 to one it does not.
test.describe(
  "api keys",
  { tag: ["@api-keys-user", "@file-uploads", "@app", "@auth"] },
  () => {
    test("a user creates a key, a script uses it, and a revoke ends it", async ({
      page,
      playwright,
    }) => {
      await page.goto(`${URLS.app}/sign-up`);
      await page.getByLabel("Name").fill("E2E Keys");
      await page.getByLabel("Email").fill(uniqueEmail("keys"));
      await page.getByLabel("Password").fill(PASSWORD);
      await page.getByRole("button", { name: "Create account" }).click();
      await expect(
        page.getByRole("button", { name: "Account menu" })
      ).toBeVisible();

      await page.goto(`${URLS.app}/api-keys`);
      await page.getByRole("button", { name: "New key" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Name").fill("e2e script");
      await dialog.getByRole("button", { name: "Create key" }).click();
      const banner = page
        .getByRole("status")
        .filter({ hasText: "Copy your new key now" });
      const key = (await banner.locator("code").textContent()) ?? "";
      await expect(dialog).toBeHidden();
      await expectAccessible(page);

      // No cookie, so the key alone answers for the caller.
      const script = await playwright.request.newContext();
      const status = async (bearer: string) => {
        const response = await script.get(`${URLS.api}/files`, {
          headers: { authorization: `Bearer ${bearer}` },
        });
        return response.status();
      };
      try {
        expect(await status(`${key}x`)).toBe(401);
        expect(await status(key)).toBe(403);

        await page.getByRole("button", { name: "Revoke" }).click();
        await page.getByRole("button", { name: "Revoke key" }).click();
        await expect(page.getByText("No API keys yet")).toBeVisible();
        expect(await status(key)).toBe(401);
      } finally {
        await script.dispose();
      }
    });
  }
);
