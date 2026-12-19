import { expect, register, test } from "@spectarum/playwright";
import { publish } from "../products/products.actions.ts";
import { products } from "../products/products.resource.ts";
import { cancel, pay, refund } from "./orders.actions.ts";
import { orders } from "./orders.resource.ts";
import ordersSuite from "./orders.suite.ts";

// What orders.suite.ts asks for, as Playwright tests.
register({ orders: ordersSuite });

// Flows across orders and products, written by hand.

test.describe("Orders flow", () => {
  test("paying reserves stock, refunding returns it", async ({ api, call, create }) => {
    const product = await create(products, { stock: 5 }); // its category is created too
    await call(publish, { id: product.id }, { expect: 200 });

    const order = await api.orders.create(
      { items: [{ productId: product.id, quantity: 2 }] },
      { expect: 201 },
    );
    expect(order.body.total).toBeCloseTo(product.price * 2);

    await test.step("pay", async () => {
      await call(pay, { id: order.body.id }, { expect: 200 });
      expect((await api.products.retrieve(product.id)).body.stock).toBe(3);
    });
    await test.step("refund", async () => {
      await call(refund, { id: order.body.id }, { expect: 200 });
      expect((await api.products.retrieve(product.id)).body.stock).toBe(5);
    });
  });

  test("a paid order cannot be cancelled", async ({ call, create }) => {
    const order = await create(orders);
    await call(pay, { id: order.id }, { expect: 200 });
    await call(cancel, { id: order.id }, { expect: 409 });
  });

  test("a viewer can list products but not create them", async ({ as, build }) => {
    const viewer = await as(["products.view"]);
    await viewer.client(products).table({ expect: 200 });
    const { body } = await build(products);
    await viewer.client(products).create(body, { expect: 403 });
  });
});
