import {
  type FormDriver,
  formSuite,
  type MobileCaseContext,
  openLink,
  tap,
  textOf,
} from "@spectarum/appium";
import { register } from "@spectarum/vitest";
import { orders } from "../api/admin/orders/orders.resource.ts";
import { archive } from "../api/admin/products/products.actions.ts";
import { app, asLena, link } from "./app.ts";
import { checkoutForm } from "./basket.form.ts";
import { productsOnSale } from "./shop.pages.ts";

/** Fills the basket as a customer does: signs in, opens a product, and adds it. */
async function fillBasket(driver: WebdriverIO.Browser, context: MobileCaseContext) {
  await asLena(driver, context);
  await addProduct(driver, context);
}

/** Adds a product made for the case, and goes back to the basket. */
async function addProduct(driver: WebdriverIO.Browser, context: MobileCaseContext) {
  const product = await context.create(productsOnSale);
  await openLink(driver, `${link}/products/${product.id}`);
  await tap(driver, "add-to-basket");
  await tap(driver, "tab-basket");
  return product;
}

/** The order the app says it placed is the staff's to pack: from the app, to the address typed. */
async function staffSeeIt(form: FormDriver, context: MobileCaseContext) {
  const text = await textOf(form.driver, "success");
  const id = Number(/#(\d+)/.exec(text)?.[1]);
  const http = context.http("admin");
  context.cleanup({ label: `orders ${id}`, remove: () => http.delete(`/orders/${id}`) });
  const { body } = await context.client(orders).retrieve(id, { expect: 200 });
  context.assert.matches(body, {
    status: "pending",
    total: 24.5,
    placedFrom: "app",
    shippingAddress: { line1: "12 Market Street", postalCode: "10115", country: "DE" },
  });
}

register([
  formSuite(checkoutForm, {
    app,
    beforeOpen: fillBasket,
    afterAccepted: staffSeeIt,
    a11y: true,
    rotate: true,
    cases: [
      {
        title: "says when a product is no longer on sale, and orders the rest once it is removed",
        async run(form, context) {
          const product = await addProduct(form.driver, context);
          await context.call(archive, { id: product.id }, { expect: 200 });
          await form.fill();
          await form.submit();
          context.assert.equal(
            await textOf(form.driver, "problem"),
            "Something in your basket is no longer on sale.",
          );
          await tap(form.driver, `remove-${product.id}`);
          await form.submit();
          await form.expectAccepted();
          await staffSeeIt(form, context);
        },
      },
    ],
  }),
]);
