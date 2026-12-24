import { expect, register, test } from "@spectarum/playwright";
import { archive, publish } from "../../admin/products/products.actions.ts";
import { products } from "../../admin/products/products.resource.ts";
import { catalog } from "./catalog.resource.ts";
import suite from "./catalog.suite.ts";

register({ catalog: suite });

// What the staff do in the dashboard's API, as a customer sees it.
test("a product is on sale from publishing to archiving", async ({ api, create, call }) => {
  const product = await create(products);
  await api.catalog.retrieve(product.id, { expect: 404 });

  await call(publish, { id: product.id }, { expect: 200 });
  const shown = await api.catalog.retrieve(product.id, { expect: 200 });
  expect(shown.body).toMatchObject({ name: product.name, price: product.price });

  await call(archive, { id: product.id }, { expect: 200 });
  await api.catalog.retrieve(product.id, { expect: 404 });
});

test("a customer sees whether a product is in stock, never how many", async ({
  api,
  create,
  call,
}) => {
  const product = await create(products, { stock: 0 });
  await call(publish, { id: product.id }, { expect: 200 });
  const { body } = await api.catalog.retrieve(product.id, { expect: 200 });
  expect(body.inStock).toBe(false);
  expect(body).not.toHaveProperty("stock");
});

test("anyone may look at the catalogue", async ({ scope }) => {
  await scope.client(catalog).table({ auth: false, expect: 200 });
});
