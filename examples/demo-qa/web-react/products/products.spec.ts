import { expect, register } from "@spectarum/playwright";
import { formSuite, tableSuite } from "@spectarum/playwright/forms";
import { signIn } from "../../web/sign-in.ts";
import { productFormFull, productsTable } from "./products.pages.ts";

register([
  tableSuite(productsTable, { signIn, tags: ["pages"], a11y: true }),
  formSuite(productFormFull, {
    signIn,
    tags: ["forms"],
    a11y: true,
    cases: [
      {
        title: "saves what every control holds",
        async run(form, { page }) {
          const created = page.waitForResponse(
            (r) => r.request().method() === "POST" && r.url().endsWith("/api/v1/products"),
          );
          await form.fill();
          await form.submit();
          await form.expectAccepted();
          const saved = (await (await created).json()).data;
          expect(saved.discount_percent).toBe(15);
          expect([...saved.tags].sort()).toEqual(["gift", "sale"]);
          expect([...saved.channels].sort()).toEqual(["marketplace", "store"]);
        },
      },
      {
        title: "previews the description as markdown",
        async run(form, { page }) {
          await form.fill({ description: "**Solid oak**, hand finished" });
          await page.getByRole("tab", { name: "Preview" }).click();
          await expect(page.getByRole("tabpanel").locator("strong")).toHaveText("Solid oak");
          await page.getByRole("tab", { name: "Write" }).click();
          await expect(page.getByLabel("Description")).toHaveValue("**Solid oak**, hand finished");
        },
      },
    ],
  }),
]);
