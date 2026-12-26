import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { expectAccessible } from "../lib/axe.ts";
import { SEED_ADMIN, URLS } from "../lib/project.ts";

// `/payments?payment=<id>`: the link another screen uses to open one payment. The address
// is the panel's only state, so each test reads both. The payments come from the api, not
// from the seed's ids, so the spec holds in a project that seeds its own.

interface Listed {
  id: string;
  referenceId: string;
}

/** The payments the seeded admin sees with one status, read with the browser's session. */
async function listed(page: Page, status: string): Promise<Listed[]> {
  const res = await page.request.get(
    `${URLS.api}/admin/payment/payments?status=${status}`,
    { headers: { "x-auth-audience": "admin" } }
  );
  expect(res.status()).toBe(200);
  const { payments } = (await res.json()) as { payments: Listed[] };
  expect(payments.length, `the seed has a ${status} payment`).toBeGreaterThan(
    0
  );
  return payments;
}

async function first(page: Page, status: string): Promise<Listed> {
  const [payment] = await listed(page, status);
  if (payment === undefined) {
    throw new Error(`No ${status} payment.`);
  }
  return payment;
}

function dock(page: Page): Locator {
  return page.locator("aside").filter({
    has: page.locator('button[aria-label^="Close "]'),
  });
}

function link(id: string): string {
  return `${URLS.admin}/payments?payment=${id}`;
}

test.describe("payment link", { tag: ["@admin", "@auth"] }, () => {
  // Tall, so the list keeps empty space under its last row.
  test.use({ viewport: { width: 1280, height: 1600 } });

  test.beforeEach(async ({ page }) => {
    await page.goto(`${URLS.admin}/login`);
    await page.getByLabel("Email").fill(SEED_ADMIN.email);
    await page.getByLabel("Password").fill(SEED_ADMIN.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(`${URLS.admin}/`);
  });

  test("opens a payment the list does not show, and closing clears the link", async ({
    page,
  }) => {
    const { id } = await first(page, "successful");
    await page.goto(link(id));
    await expect(dock(page)).toContainText(id);
    await expectAccessible(page);
    // The list stays on the review queue, which holds no successful payment.
    await expect(
      page.getByRole("button", { name: /^Submitted/ }).first()
    ).toHaveAttribute("aria-pressed", "true");

    await dock(page).locator('button[aria-label^="Close "]').click();
    await expect(dock(page)).toHaveCount(0);
    await expect(page).toHaveURL(`${URLS.admin}/payments`);
  });

  test("a click outside the panel and a status chip clear the link too", async ({
    page,
  }) => {
    const { id } = await first(page, "successful");
    await page.goto(link(id));
    await expect(dock(page)).toContainText(id);
    await page.getByRole("heading", { name: "Payments", exact: true }).click();
    await expect(dock(page)).toHaveCount(0);
    await expect(page).toHaveURL(`${URLS.admin}/payments`);

    await page.goto(link(id));
    await expect(dock(page)).toContainText(id);
    await page.getByRole("button", { name: /^Failed/ }).click();
    await expect(dock(page)).toHaveCount(0);
    await expect(page).toHaveURL(`${URLS.admin}/payments`);
  });

  test("Back and Forward show the payment the address names", async ({
    page,
  }) => {
    const queued = await first(page, "submitted");
    const settled = await first(page, "successful");
    await page.goto(`${URLS.admin}/payments`);
    const row = page
      .locator("tbody tr")
      .filter({ hasText: queued.referenceId });
    await row.getByText(queued.referenceId).click();
    await expect(dock(page)).toContainText(queued.id);
    await expect(page).toHaveURL(link(queued.id));

    // A dialog opened on one payment must not wait on the next one.
    await dock(page).getByRole("button", { name: "Reject…" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    // A link followed inside the app, which adds a history entry and keeps the page.
    await page.evaluate((href) => {
      history.pushState(history.state, "", href);
    }, link(settled.id));
    await expect(dock(page)).toContainText(settled.id);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.goBack();
    await expect(page).toHaveURL(link(queued.id));
    await expect(dock(page)).toContainText(queued.id);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.goForward();
    await expect(dock(page)).toContainText(settled.id);

    // A row click replaced its entry, so Back past the first payment leaves the screen.
    await page.goBack();
    await page.goBack();
    await expect(page).toHaveURL(`${URLS.admin}/`);
  });

  test("an unknown id says so, and a malformed one opens no panel", async ({
    page,
  }) => {
    await page.goto(link("no-such-payment"));
    await expect(dock(page)).toContainText("Payment not found");
    await expect(dock(page)).toContainText("no-such-payment");
    await dock(page).locator('button[aria-label^="Close "]').click();
    await expect(dock(page)).toHaveCount(0);
    await expect(page).toHaveURL(`${URLS.admin}/payments`);

    await page.goto(link("..%2F..%2Fusers%3Fx"));
    await expect(page.locator("tbody tr").first()).toBeVisible();
    await expect(dock(page)).toHaveCount(0);
  });
});
