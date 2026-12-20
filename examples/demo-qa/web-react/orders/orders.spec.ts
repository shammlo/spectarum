import { expect, register, test } from "@spectarum/playwright";
import { formSuite, signIn as signInBrowser, tableSuite } from "@spectarum/playwright/forms";
import { orders } from "../../api/admin/orders/orders.resource.ts";
import { signIn } from "../../web/sign-in.ts";
import { cardPaymentForm, orderForm, ordersTable } from "./orders.pages.ts";

register([
  tableSuite(ordersTable, { signIn, tags: ["pages"], a11y: true }),
  formSuite(orderForm, {
    signIn,
    tags: ["forms"],
    a11y: true,
    cases: [
      // The API checks each line and reports the error on the line: items.0.quantity.
      { title: "rejects a quantity of 0", set: { quantity: 0 }, error: "quantity" },
    ],
  }),
  // A form inside an iframe, in a dialog: the payment provider's card form.
  formSuite(cardPaymentForm, { signIn, tags: ["forms"], a11y: true }),
]);

test.describe("order detail page", () => {
  test.beforeEach(async ({ page, api }) => {
    await signInBrowser(page, api.platform("admin"), signIn);
  });

  test("pays an order, and keeps a note on it", async ({ page, create, api }) => {
    const order = await create(orders);
    await page.goto(`/app/orders/${order.id}`);
    await expect(page.getByRole("heading", { name: `Order #${order.id}` })).toBeVisible();
    await page.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(page.getByText(`Order #${order.id} paid.`)).toBeVisible();
    const { body } = await api.orders.retrieve(order.id);
    expect(body.status).toBe("paid");

    await page.getByLabel("Add a note").fill("Gift wrap, please.");
    await page.getByRole("button", { name: /add note/i }).click();
    await expect(page.getByText("Gift wrap, please.")).toBeVisible();
  });
});
