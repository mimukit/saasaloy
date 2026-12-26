import { expect, test } from "@playwright/test";

import { expectAccessible } from "../lib/axe.ts";
import { uniqueEmail } from "../lib/fixtures.ts";
import { URLS } from "../lib/project.ts";
import { PASSWORD, signInAdmin } from "../lib/session.ts";

// An organization gets its second member. The owner makes the organization and the
// invitation on the admin screen. No screen accepts one, because that page belongs to the
// app a project builds, so the invited person signs up and accepts on the api, as that page
// will, in a request context of their own.
test.describe("teams invite", { tag: ["@teams", "@admin", "@auth"] }, () => {
  test("an owner invites a person, who accepts and shows up as a member", async ({
    page,
    playwright,
  }) => {
    const email = uniqueEmail("invitee");
    const name = `E2E ${email.slice("e2e-invitee-".length, email.indexOf("@"))}`;

    await signInAdmin(page);
    await page.goto(`${URLS.admin}/teams`);
    await page.getByRole("button", { name: "New organization" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole("table").getByText(name, { exact: true }).click();
    const invitations = page.getByRole("region", { name: "Invitations" });
    await invitations.getByLabel("Email").fill(email);
    await invitations.getByRole("button", { name: "Invite" }).click();
    await expect(invitations.getByText("member · pending")).toBeVisible();
    const invitationId = await invitations
      .locator("code")
      .first()
      .textContent();
    await expectAccessible(page);

    const invited = await playwright.request.newContext({
      extraHTTPHeaders: { origin: URLS.app },
    });
    try {
      const signedUp = await invited.post(`${URLS.api}/auth/sign-up/email`, {
        data: { email, name: "E2E Invitee", password: PASSWORD },
      });
      expect(signedUp.status(), await signedUp.text()).toBe(200);
      const accepted = await invited.post(
        `${URLS.api}/auth/organization/accept-invitation`,
        { data: { invitationId } }
      );
      expect(accepted.status(), await accepted.text()).toBe(200);
    } finally {
      await invited.dispose();
    }

    await page.reload();
    await page.getByRole("table").getByText(name, { exact: true }).click();
    const members = page.getByRole("region", { name: "Members" });
    await expect(members.getByText(email)).toBeVisible();
    await expect(
      page.getByText("This organization has no pending invitations.")
    ).toBeVisible();
  });
});
