import { expect, test } from "@playwright/test";

import { expectAccessible } from "../lib/axe.ts";
import { uniqueEmail } from "../lib/fixtures.ts";
import { URLS } from "../lib/project.ts";
import { PASSWORD, signInAdmin } from "../lib/session.ts";

// The first purchase, through the console provider: the button opens a checkout, the
// provider's event goes through the queue, the consumer writes the row, and the page shows
// the plan. Every seeded admin has a subscription already, so the spec makes an admin who
// has none.
//
// It needs `SUBSCRIPTION_PROVIDER=console` and `QUEUE_PROVIDER=memory` in `apps/api/.env`,
// the local values, and `SUBSCRIPTION_APP_URL` on the admin's origin when that is not
// `http://localhost:3001`, as in a linked worktree.
test.describe(
  "subscription checkout",
  {
    tag: [
      "@subscription",
      "@subscription-console",
      "@queue-memory",
      "@admin",
      "@auth",
    ],
  },
  () => {
    test("an account with no subscription buys a plan", async ({
      browser,
      page,
    }) => {
      const email = uniqueEmail("buyer");
      await signInAdmin(page);
      const created = await page.request.post(`${URLS.api}/admin/members`, {
        data: { email, name: "E2E Buyer", password: PASSWORD },
        headers: { origin: URLS.admin, "x-auth-audience": "admin" },
      });
      expect(created.status(), await created.text()).toBe(201);

      const context = await browser.newContext();
      try {
        const buyer = await context.newPage();
        await signInAdmin(buyer, { email, password: PASSWORD });
        await buyer.goto(`${URLS.admin}/subscription`);
        await expect(buyer.getByText("no subscription")).toBeVisible();

        const plan = buyer.getByRole("listitem").filter({ hasText: "Pro" });
        await plan.getByRole("button", { name: "Subscribe" }).click();
        // The console checkout sends the browser straight back.
        await expect(plan.getByText("current", { exact: true })).toBeVisible();
        await expect(buyer).toHaveURL(
          new RegExp(`^${URLS.admin}/subscription`)
        );
        await expect(buyer.getByText("no subscription")).toBeHidden();
        // The plan has a trial, so the row starts in it.
        await expect(buyer.getByText("trialing")).toBeVisible();
        await expectAccessible(buyer);
      } finally {
        await context.close();
      }
    });
  }
);
