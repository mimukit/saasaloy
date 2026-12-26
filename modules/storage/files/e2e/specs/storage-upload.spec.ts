import { expect, test } from "@playwright/test";

import { expectAccessible } from "../lib/axe.ts";
import { uniqueEmail } from "../lib/fixtures.ts";
import { URLS } from "../lib/project.ts";
import { signInAdmin } from "../lib/session.ts";

// Bytes through the storage capability and back: the browser sends a file to the target the
// api issued, the row turns ready, the signed link gives the same bytes, and a delete takes the
// row away. `storage` has no screen of its own, so the spec uses the one `file-uploads` ships.
//
// Under a provider that signs no URL, such as `storage-memory`, the browser uploads through
// the api, so `STORAGE_PROXY_URL` in `apps/api/.env` has to name the api's origin.
test.describe(
  "storage upload",
  { tag: ["@storage", "@file-uploads", "@admin", "@auth"] },
  () => {
    test("a file goes up, comes back whole and is deleted", async ({
      page,
    }) => {
      // `uniqueEmail` is the suite's one source of a name no other run used.
      const name = `${uniqueEmail("file").split("@")[0] ?? "e2e"}.txt`;
      const text = `sent by ${name}`;

      await signInAdmin(page);
      await page.goto(`${URLS.admin}/files`);
      await expect(page.getByRole("heading", { name: "Files" })).toBeVisible();
      await page.locator("#file-uploads-files").setInputFiles({
        buffer: Buffer.from(text),
        mimeType: "text/plain",
        name,
      });
      await page.getByRole("button", { exact: true, name: "Upload" }).click();
      const row = page.getByRole("row").filter({ hasText: name });
      await expect(row).toContainText("ready");
      await expectAccessible(page);

      const issued = page.waitForResponse((response) =>
        /\/files\/[^/]+\/download$/.test(new URL(response.url()).pathname)
      );
      await row.getByRole("button", { name: "Download" }).click();
      const answer = await issued;
      const { url } = (await answer.json()) as { url: string };
      const target = new URL(url, URLS.api).href;
      const served = await page.request.get(target);
      expect(served.status()).toBe(200);
      expect(await served.text()).toBe(text);

      await row.getByRole("button", { name: "Delete" }).click();
      await page.getByRole("button", { name: "Delete file" }).click();
      await expect(row).toHaveCount(0);
    });
  }
);
