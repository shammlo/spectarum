import type { Page } from "@playwright/test";
import { expect, signedInTest as test } from "./fixtures.ts";

async function chooseCategory(page: Page, name: string) {
  await page.getByRole("combobox", { name: "Category" }).click();
  await page.getByRole("option", { name, exact: true }).click();
}

async function firstCategory(admin: { get(path: string): Promise<unknown> }) {
  const [category] = (await admin.get("/categories/all")) as { id: number; name: string }[];
  if (!category) throw new Error("The demo API has no categories.");
  return category;
}

test("saves a valid product", async ({ page, admin, unique }) => {
  const category = await firstCategory(admin);
  await page.goto("/app/products/new");
  const name = unique("Lamp");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("SKU").fill(unique("SKU").toUpperCase());
  await page.getByLabel("Price").fill("49.90");
  await chooseCategory(page, category.name);
  await page.getByRole("radio", { name: "Published" }).check();

  const created = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/products") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save" }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  const { data } = (await response.json()) as { data: { id: number; status: string } };
  admin.cleanup(`/products/${data.id}`);

  expect(data.status).toBe("published");
  await expect(page.getByRole("status")).toHaveText(`Product "${name}" saved.`);
  await expect(page.getByRole("combobox", { name: "Category" })).toHaveText("Choose a category");
});

test("edits a product: opens with its values and saves with PATCH", async ({
  page,
  admin,
  unique,
}) => {
  const category = await firstCategory(admin);
  const product = (await admin.post("/products", {
    name: unique("Lamp"),
    sku: unique("SKU").toUpperCase(),
    price: 49.9,
    category_id: category.id,
    status: "draft",
  })) as { id: number; name: string };
  admin.cleanup(`/products/${product.id}`);

  await page.goto(`/app/products/${product.id}/edit`);
  await expect(page.getByRole("heading", { name: "Edit product" })).toBeVisible();
  await expect(page.getByLabel("Name")).toHaveValue(product.name);
  await expect(page.getByLabel("Price")).toHaveValue("49.9");
  await expect(page.getByRole("combobox", { name: "Category" })).toHaveText(category.name);
  await expect(page.getByRole("radio", { name: "Draft" })).toBeChecked();

  const name = unique("Desk lamp");
  await page.getByLabel("Name").fill(name);
  const saved = page.waitForResponse((r) => r.url().endsWith(`/api/v1/products/${product.id}`));
  await page.getByRole("button", { name: "Save changes" }).click();
  const response = await saved;
  expect(response.request().method()).toBe("PATCH");
  expect(response.status()).toBe(200);
  await expect(page.getByRole("status")).toHaveText(`Product "${name}" updated.`);
  // The form keeps the saved values, ready for another change.
  await expect(page.getByLabel("Name")).toHaveValue(name);
});

test("links each missing required field to its error, without sending anything", async ({
  page,
}) => {
  await page.goto("/app/products/new");
  let posted = false;
  page.on("request", (r) => {
    if (r.method() === "POST") posted = true;
  });
  await page.getByRole("button", { name: "Save" }).click();

  for (const [label, message] of [
    ["Name", "Name is required."],
    ["SKU", "SKU is required."],
    ["Price", "Price is required."],
  ] as const) {
    const field = page.getByLabel(label);
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleErrorMessage(message);
  }
  const category = page.getByRole("combobox", { name: "Category" });
  await expect(category).toHaveAccessibleErrorMessage("Choose a category.");
  await expect(page.getByLabel("Stock (optional)")).not.toHaveAttribute("aria-invalid");
  expect(posted).toBe(false);

  // Typing clears that field's error only.
  await page.getByLabel("Name").fill("Desk");
  await expect(page.getByLabel("Name")).not.toHaveAttribute("aria-invalid");
  await expect(page.getByLabel("SKU")).toHaveAttribute("aria-invalid", "true");
});

test("puts the API's errors on the fields they belong to", async ({ page, admin, unique }) => {
  const category = await firstCategory(admin);
  await page.goto("/app/products/new");
  await page.getByLabel("Name").fill(unique());
  await page.getByLabel("SKU").fill("bad sku");
  await page.getByLabel("Price").fill("-1");
  await chooseCategory(page, category.name);
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByLabel("SKU")).toHaveAccessibleErrorMessage(/^SKU must be 3-32 characters/);
  await expect(page.getByLabel("Price")).toHaveAccessibleErrorMessage(
    "Ensure this value is greater than or equal to 0.",
  );
  await expect(page.getByLabel("Name")).not.toHaveAttribute("aria-invalid");
  await expect(page.getByRole("status")).toHaveText("");
});

test("the category combobox works from the keyboard", async ({ page, admin }) => {
  const category = await firstCategory(admin);
  await page.goto("/app/products/new");
  const combobox = page.getByRole("combobox", { name: "Category" });
  await expect(page.getByRole("option")).toHaveCount(0);
  await combobox.focus();
  await page.keyboard.press("ArrowDown");
  await expect(combobox).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("option").first()).toHaveText(category.name);
  await page.keyboard.press("Enter");
  await expect(combobox).toHaveText(category.name);
  await expect(combobox).toHaveAttribute("aria-expanded", "false");
});

test("sends a signed-out visitor to the login page and back", async ({ browser }) => {
  const page = await browser.newPage();
  await page.goto("/app/products/new");
  await expect(page).toHaveURL(/\/app\/login\?next=%2Fapp%2Fproducts%2Fnew$/);
  await page.getByLabel("Email").fill("admin@spectarum.store");
  await page.getByLabel("Password").fill("spectarum-admin");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/app\/products\/new$/);
  await page.close();
});
