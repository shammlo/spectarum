import { expect, test } from "@spectarum/vitest";
import { pay, refund } from "../orders/orders.actions.ts";
import { publish } from "../products/products.actions.ts";
import { products } from "../products/products.resource.ts";

test("paying reserves stock, refunding returns it", async ({ api, create }) => {
  const product = await create(products, { stock: 5 }); // its category is created too
  await api.call(publish, { id: product.id }, { expect: 200 });
  const order = await api.orders.create(
    { items: [{ productId: product.id, quantity: 2 }] },
    { expect: 201 },
  );

  await api.call(pay, { id: order.body.id }, { expect: 200 });
  expect((await api.products.retrieve(product.id)).body.stock).toBe(3);
  await api.call(refund, { id: order.body.id }, { expect: 200 }); // paid orders cannot be deleted
  expect((await api.products.retrieve(product.id)).body.stock).toBe(5);
});

test("a viewer can list products but not create them", async ({ as, build }) => {
  const viewer = await as(["products.view"]);
  await viewer.client(products).table({ expect: 200 });
  const { body } = await build(products);
  await viewer.client(products).create(body, { expect: 403 });
});
