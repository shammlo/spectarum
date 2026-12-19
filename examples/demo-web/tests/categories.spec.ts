import { expect, PNG, signedInTest as test } from "./fixtures.ts";

test("creates a category with an image", async ({ page, admin, unique }) => {
  await page.goto("/app/categories/new");
  const name = unique("Lighting");
  await page.locator('[data-spectarum-field="name"]').fill(name);
  await page.getByLabel("Description").fill("Lamps and bulbs.");
  await page
    .locator('[data-spectarum-field="image"]')
    .setInputFiles({ name: "lamp.png", mimeType: "image/png", buffer: PNG });

  const created = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/categories") && r.request().method() === "POST",
  );
  await page.locator("[data-spectarum-submit]").click();
  const { data } = (await (await created).json()) as { data: { id: number } };
  admin.cleanup(`/categories/${data.id}`);

  await expect(page.locator("[data-spectarum-success]")).toHaveText(`Category "${name}" created.`);
  const stored = (await admin.get(`/categories/${data.id}`)) as { data: { image_url: string } };
  expect(stored.data.image_url).toBe(`/media/categories/${data.id}/lamp.png`);
});

test("shows the API's errors in data-spectarum-error, not through ARIA", async ({ page }) => {
  await page.goto("/app/categories/new");
  await page.getByLabel("Description").fill("x".repeat(501));
  await page.locator("[data-spectarum-submit]").click();

  await expect(page.locator('[data-spectarum-error="name"]')).toHaveText(
    "This field may not be blank.",
  );
  await expect(page.locator('[data-spectarum-error="description"]')).toHaveText(
    "Ensure this field has no more than 500 characters.",
  );
  await expect(page.locator('[data-spectarum-field="name"]')).not.toHaveAttribute("aria-invalid");
  await expect(page.locator('[data-spectarum-error="image"]')).toBeHidden();
});

test("an image of the wrong type is rejected on the image field", async ({
  page,
  admin,
  unique,
}) => {
  await page.goto("/app/categories/new");
  await page.locator('[data-spectarum-field="name"]').fill(unique());
  await page
    .locator('[data-spectarum-field="image"]')
    .setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
  const created = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/categories") && r.request().method() === "POST",
  );
  await page.locator("[data-spectarum-submit]").click();
  const { data } = (await (await created).json()) as { data: { id: number } };
  // The category is created before the upload fails.
  admin.cleanup(`/categories/${data.id}`);

  await expect(page.locator('[data-spectarum-error="image"]')).toHaveText(/^Upload a valid image/);
  await expect(page.locator("[data-spectarum-success]")).toHaveText("");
});
