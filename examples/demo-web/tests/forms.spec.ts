import { type FormDriver, openForm } from "@spectarum/playwright/forms";
import { categoryForm } from "../forms/category.form.ts";
import { productForm } from "../forms/product.form.ts";
import { signupForm } from "../forms/signup.form.ts";
import { expect, signedInTest, test } from "./fixtures.ts";

// Every demo-web form, filled from its spec alone: no locators in the tests.

/** The record the form created, read from the response its success waited for. */
async function created(form: FormDriver): Promise<{ id: number }> {
  const response = form.acceptedResponse;
  if (!response) throw new Error("The form's success has no response to read.");
  return ((await response.json()) as { data: { id: number } }).data;
}

signedInTest(
  "product form: fills, submits and is accepted",
  async ({ page, admin, unique }, testInfo) => {
    const form = await openForm(page, productForm, { seed: testInfo.title, unique });
    await form.fill();
    await form.submit();
    await form.expectAccepted();
    const data = await created(form);
    admin.cleanup(`/products/${data.id}`);
  },
);

signedInTest("product form: shows each field's own error", async ({ page, unique }) => {
  const form = await openForm(page, productForm, { unique });
  await form.fill({ name: null, price: null, category: null });
  await form.submit();
  await form.expectError("name", "Name is required.");
  await form.expectError("price", "Price is required.");
  await form.expectError("category", "Choose a category.");
  expect((await form.errorOf("sku")).found).toBe(false);
});

signedInTest("product form: shows the API's error on the field", async ({ page, unique }) => {
  const form = await openForm(page, productForm, { unique });
  await form.fill({ sku: "--" });
  await form.submit();
  await form.expectError("sku", /SKU must be 3-32 characters/);
});

signedInTest(
  "category form: uploads an image and is accepted",
  async ({ page, admin, unique }, testInfo) => {
    const form = await openForm(page, categoryForm, { seed: testInfo.title, unique });
    await form.fill();
    await form.submit();
    await form.expectAccepted();
    const data = await created(form);
    admin.cleanup(`/categories/${data.id}`);
    const saved = (await admin.get(`/categories/${data.id}`)) as {
      data: { image_url: string | null };
    };
    expect(saved.data.image_url).toMatch(/\.(png|jpe?g|webp)$/);
  },
);

signedInTest("category form: shows the name's error by its attribute", async ({ page }) => {
  const form = await openForm(page, categoryForm);
  await form.fill({ name: null, image: null });
  await form.submit();
  const error = await form.expectError("name");
  expect(error.readings[0]).toMatchObject({ found: true });
});

test("signup form: fills every control and reaches the welcome page", async ({ page }) => {
  const form = await openForm(page, signupForm, { seed: 1 });
  const filled = await form.fill({ plan: "Team" });
  expect(filled.find((f) => f.field === "company")).toMatchObject({ filled: true });
  await form.submit();
  await form.expectAccepted();
});

test("signup form: leaves company alone on the Free plan", async ({ page }) => {
  const form = await openForm(page, signupForm, { seed: 2 });
  const filled = await form.fill({ plan: "Free" });
  expect(filled.find((f) => f.field === "company")).toMatchObject({ filled: false });
  await form.submit();
  await form.expectAccepted();
});

test("signup form: the browser's own validation is the field's error", async ({ page }) => {
  const form = await openForm(page, signupForm);
  await form.fill({ password: "short" });
  await form.submit();
  const error = await form.expectError("password");
  expect(error.readings.find((r) => r.rule === "native")).toMatchObject({ found: true });
  await expect(page).toHaveURL(/\/app\/signup$/);
});
