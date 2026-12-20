import { expect, test } from "@spectarum/playwright";
import { signIn as signInBrowser } from "@spectarum/playwright/forms";
import { roles, users } from "../../api/admin/access/access.resource.ts";
import { products } from "../../api/admin/products/products.resource.ts";
import { signIn } from "../../web/sign-in.ts";

// What the React app does beyond a form or a table, each as a user does it. Records come from
// the API and are deleted afterwards, as in the suites.

test.describe("signed in", () => {
  test.beforeEach(async ({ page, api }) => {
    await signInBrowser(page, api.platform("admin"), signIn);
  });

  test("the command menu opens a page by its name", async ({ page }) => {
    await page.goto("/app/dashboard");
    // The shortcut is listened for once the app has rendered: wait for the signed-in dashboard.
    await expect(page.getByRole("heading", { name: /^Welcome back/ })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    const menu = page.getByRole("dialog", { name: "Go to a page" });
    await menu.getByLabel("Page to go to").fill("Customers");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/app\/customers$/);
    await expect(menu).toBeHidden();
  });

  test("an edit saved by someone else since is offered, not overwritten", async ({
    page,
    create,
    api,
  }) => {
    const product = await create(products);
    await page.goto(`/app/products/${product.id}/edit`);
    await expect(page.getByLabel("Name")).toHaveValue(product.name);
    // Someone else renames it after the page loaded.
    const theirs = `${product.name} (theirs)`;
    await api.products.patch(product.id, { name: theirs });

    await page.getByLabel("Name").fill(`${product.name} (mine)`);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("alert")).toContainText("Someone else saved this product");
    expect((await api.products.retrieve(product.id)).body.name).toBe(theirs);

    await page.getByRole("button", { name: "Load the latest version" }).click();
    await expect(page.getByLabel("Name")).toHaveValue(theirs);
  });

  test("a CSV import with a wrong row lists it by line, and imports nothing", async ({ page }) => {
    await page.goto("/app/products");
    await page.getByRole("button", { name: "Import" }).click();
    const dialog = page.getByRole("dialog", { name: "Import products" });
    const csv = ["name,sku,price,category", "Desk lamp,QA-IMPORT-1,not-a-price,Lighting"].join(
      "\n",
    );
    await dialog.getByLabel("CSV file").setInputFiles({
      name: "products.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    });
    await dialog.getByRole("button", { name: "Import" }).click();
    const problems = dialog.getByRole("alert");
    await expect(problems).toContainText("Nothing was imported.");
    await expect(problems.getByRole("row", { name: /^2 price / })).toBeVisible();
  });

  test("a deleted product goes to the trash and comes back from it", async ({
    page,
    create,
    api,
  }) => {
    const product = await create(products);
    await api.products.delete(product.id);
    await page.goto("/app/products/trash");
    // Other tests fill the trash too: find this one by its SKU.
    await page.getByRole("searchbox").fill(product.sku);
    const row = page.getByRole("row").filter({ hasText: product.sku });
    await row.getByRole("button", { name: "Actions" }).click();
    await page.getByRole("menuitem", { name: "Restore" }).click();
    await expect(page.getByText(`"${product.name}" restored.`)).toBeVisible();
    expect((await api.products.retrieve(product.id)).status).toBe(200);
    // Deleted by hand above, so the run's cleanup counts it gone: back to the trash it goes.
    await api.products.delete(product.id);
  });
});

test("a forgotten password is reset through the emailed link", async ({
  page,
  create,
  request,
  scope,
}) => {
  // An account of its own: a role, then a user with it.
  const role = await create(roles);
  const member = await create(users, {
    email: `${scope.run.unique("reset")}@example.test`,
    password: "Old-passw0rd!",
    roleId: role.id,
  });
  await page.goto("/app/forgot-password");
  await page.getByLabel("Email").fill(member.email);
  await page.getByRole("button", { name: "Send the link" }).click();
  await expect(page.getByText(/we sent a link/)).toBeVisible();

  // The demo API "sends" the email to its outbox.
  await page.goto("/app/outbox");
  const email = page
    .getByRole("article")
    .filter({ hasText: `To: ${member.email}` })
    .first();
  // A kit button rendered as a link: role="button" on an <a>.
  await email.getByText("Open the link", { exact: true }).click();
  await page.getByLabel("New password", { exact: true }).fill("N3w-passw0rd!");
  await page.getByLabel("Confirm new password").fill("N3w-passw0rd!");
  await page.getByRole("button", { name: "Set the password" }).click();
  await expect(page.getByText("Password changed. Sign in with the new one.")).toBeVisible();

  const login = (password: string) =>
    request.post(`${process.env.API_URL}/api/v1/auth/login`, {
      data: { email: member.email, password },
    });
  expect((await login("N3w-passw0rd!")).status()).toBe(200);
  expect((await login("Old-passw0rd!")).status()).toBe(401);
});
