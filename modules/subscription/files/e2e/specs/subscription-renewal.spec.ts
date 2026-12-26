import { expect, test } from "@playwright/test";

import { expectAccessible } from "../lib/axe.ts";
import { uniqueEmail } from "../lib/fixtures.ts";
import { URLS } from "../lib/project.ts";
import { PASSWORD, signInAdmin } from "../lib/session.ts";

// The Renewal card, from an unpaid period to a paid one: the subscriber starts a bKash
// payment and sends its transaction id, staff confirm it on the Payments page, and the paid
// date moves by one month.
//
// A trial of three days puts the end of the period inside the renewal window at once, so the
// spec waits for no clock and writes no row by hand. It needs what `subscription-checkout`
// needs, `manual` in `PAYMENT_PROVIDER`, bKash on in `packages/payment/src/index.ts`, and a
// plan like this in `packages/subscription/src/plans.ts`:
//
//   { id: "by-hand", name: "By hand", trialDays: 3, renewal: "payment",
//     price: { monthly: { amount: 49_900, currency: "BDT" } } }
//
// A project that sells no such plan has no Renewal card, so there the spec skips.

interface Overview {
  plans: { name: string; renewal: string; trialDays: number | null }[];
  renewal: { dueAt: string; methods: { id: string }[] } | null;
}

test.describe(
  "subscription renewal",
  {
    tag: [
      "@subscription",
      "@subscription-console",
      "@queue-memory",
      "@payment-manual",
      "@admin",
      "@auth",
    ],
  },
  () => {
    test("a subscriber pays by hand, and staff confirm the next period", async ({
      browser,
      page,
    }) => {
      const email = uniqueEmail("renewer");
      await signInAdmin(page);
      const created = await page.request.post(`${URLS.api}/admin/members`, {
        data: { email, name: "E2E Renewer", password: PASSWORD },
        headers: { origin: URLS.admin, "x-auth-audience": "admin" },
      });
      expect(created.status(), await created.text()).toBe(201);

      const context = await browser.newContext();
      try {
        const buyer = await context.newPage();
        await signInAdmin(buyer, { email, password: PASSWORD });
        const overview = async (): Promise<Overview> => {
          const res = await buyer.request.get(
            `${URLS.api}/subscription/subscription`,
            { headers: { "x-auth-audience": "admin" } }
          );
          expect(res.status()).toBe(200);
          return (await res.json()) as Overview;
        };

        const dueAt = async () => {
          const { renewal } = await overview();
          return renewal?.dueAt;
        };

        const { plans } = await overview();
        const plan = plans.find(
          ({ renewal, trialDays }) =>
            renewal === "payment" && trialDays !== null && trialDays <= 7
        );
        test.skip(
          plan === undefined,
          'No plan has renewal: "payment" and a trial of 7 days or less.'
        );

        await buyer.goto(`${URLS.admin}/subscription`);
        const row = buyer.getByRole("listitem").filter({
          has: buyer.getByText(plan?.name ?? "", { exact: true }),
        });
        await row.getByRole("button", { name: "Subscribe" }).click();
        await expect(row.getByText("current", { exact: true })).toBeVisible();

        const { renewal: before } = await overview();
        expect(
          before?.methods.map(({ id }) => id),
          'No bKash. Turn it on in packages/payment/src/index.ts: manual({ methods: { bkash: { account: "01712345678", kind: "personal" } } }).'
        ).toContain("bkash");

        await buyer.getByLabel("Pay with").click();
        await buyer.getByRole("option", { name: "bKash" }).click();
        await buyer.getByRole("button", { name: "Renew", exact: true }).click();
        const send = buyer.getByRole("button", { name: "Send for review" });
        await expect(send).toBeVisible();
        await expectAccessible(buyer);

        // Ten letters and digits, as bKash prints them, and new on every run.
        const transactionId = Date.now()
          .toString(36)
          .toUpperCase()
          .padStart(10, "E");
        await buyer.getByLabel("bKash transaction ID").fill(transactionId);
        await buyer.getByLabel("Your bKash number").fill("01911111111");
        await buyer.getByLabel("Amount you sent").fill("499");
        await send.click();
        await expect(buyer.getByText("payment under review")).toBeVisible();
        await expectAccessible(buyer);
        await expect.poll(dueAt).toBe(before?.dueAt);

        await page.goto(`${URLS.admin}/payments`);
        await page
          .locator("tbody tr")
          .filter({ hasText: transactionId })
          .getByText(transactionId)
          .click();
        await page.getByRole("button", { name: "Confirm payment" }).click();

        // One calendar month, and the last day of a month that is shorter.
        const due = new Date(before?.dueAt ?? "");
        const next = new Date(due);
        next.setUTCMonth(next.getUTCMonth() + 1);
        if (next.getUTCDate() !== due.getUTCDate()) {
          next.setUTCDate(0);
        }
        await expect.poll(dueAt).toBe(next.toISOString());

        await buyer.reload();
        await expect(buyer.getByText(/^You can renew from/)).toBeVisible();
        await expect(buyer.getByText("payment under review")).toBeHidden();
        await expectAccessible(buyer);
      } finally {
        await context.close();
      }
    });
  }
);
