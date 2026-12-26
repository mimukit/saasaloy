import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

import { SEED_ADMIN, URLS } from "./project.ts";

/** The password of each account a spec makes. */
export const PASSWORD = "e2e-journey-password";

/** Sign in on the admin app through its real form, as the seeded superadmin by default. */
export async function signInAdmin(
  page: Page,
  account: { email: string; password: string } = SEED_ADMIN
): Promise<void> {
  await page.goto(`${URLS.admin}/login`);
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${URLS.admin}/`);
}
