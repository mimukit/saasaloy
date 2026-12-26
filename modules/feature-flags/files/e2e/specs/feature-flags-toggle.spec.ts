import { expect, test } from "@playwright/test";

import { expectAccessible } from "../lib/axe.ts";
import { URLS } from "../lib/project.ts";
import { signInAdmin } from "../lib/session.ts";

// A flag flips on the admin screen and the change is on the server. The switch shows the
// server's value, so it moves only after the write landed and the list came back, and the
// reload reads the row from a fresh page.
//
// The flag is the AI kill switch, because no other flow of this suite reads it. The spec
// puts it back, so a kept database starts the next run as it started this one.
const FLAG = "kill.ai";

test.describe(
  "feature flag toggle",
  { tag: ["@feature-flags", "@admin", "@auth"] },
  () => {
    test("an admin flips a flag, and it stays flipped", async ({ page }) => {
      await signInAdmin(page);
      await page.goto(`${URLS.admin}/flags`);
      const flag = page.getByRole("switch", { name: FLAG });
      await expect(flag).toBeVisible();
      await expectAccessible(page);
      const before = await flag.isChecked();

      await flag.click();
      await expect(flag).toBeChecked({ checked: !before });
      await page.reload();
      await expect(flag).toBeChecked({ checked: !before });

      await flag.click();
      await expect(flag).toBeChecked({ checked: before });
    });
  }
);
