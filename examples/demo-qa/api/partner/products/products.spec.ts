import { expect, register, test } from "@spectarum/playwright";
import { publish } from "../../admin/products/products.actions.ts";
import { products } from "../../admin/products/products.resource.ts";
import partnerProducts from "./products.suite.ts";

// What products.suite.ts asks for, as Playwright tests.
register({ partnerProducts });

// What the admin API does, as a partner sees it. Products are made (and deleted) through the
// admin API; the partner API is only read.
test.describe("Partner catalogue", () => {
  test("a draft is not shown to partners until it is published", async ({ api, create }) => {
    const product = await create(products);
    const ids = async () => (await api.partnerProducts.list({ expect: 200 })).body.map((p) => p.id);
    expect(await ids()).not.toContain(product.id);

    await api.call(publish, { id: product.id }, { expect: 200 });
    expect(await ids()).toContain(product.id);
  });

  test("shows whether a product is in stock, never how many", async ({ api, create, call }) => {
    const product = await create(products, { stock: 0 });
    await call(publish, { id: product.id }, { expect: 200 });

    const rows = (await api.partnerProducts.list({ expect: 200 })).body;
    const row = rows.find((p) => p.id === product.id);
    expect(row).toMatchObject({ sku: product.sku, inStock: false });
    expect(row).not.toHaveProperty("stock");
  });
});
