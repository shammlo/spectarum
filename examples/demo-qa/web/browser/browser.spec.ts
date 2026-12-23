import { suite, testCase } from "@spectarum/core";
import { register } from "@spectarum/playwright";

// A suite's `browser.userAgent` reaches the page and what the page sends.
register([
  suite(
    "browser user agent",
    [
      testCase("is what the page and its requests say", async ({ fixtures, assert }) => {
        const { page } = fixtures;
        if (!page) throw new Error("needs a page");
        const sent = page.waitForRequest("**/health");
        await page.goto("/health");
        assert.equal((await sent).headers()["user-agent"], "StoreApp/2.1 (Android 14)");
        const seen = await page.evaluate(() => navigator.userAgent);
        assert.equal(seen, "StoreApp/2.1 (Android 14)");
      }),
    ],
    { needs: ["page"], browser: { userAgent: "StoreApp/2.1 (Android 14)" } },
  ),
]);
