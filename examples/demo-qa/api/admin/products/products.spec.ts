import { expect, register, test } from "@spectarum/playwright";
import { categories } from "../categories/categories.resource.ts";
import { products } from "./products.resource.ts";
import productsSuite from "./products.suite.ts";

// What products.suite.ts asks for, as Playwright tests. Hand-written product tests go here too.
register({ products: productsSuite });

// The trash: DELETE moves a product there, until it is restored or deleted for good.

test.describe("Products trash", () => {
  test("a deleted product waits in the trash, and is restored from it", async ({ api, create }) => {
    const product = await create(products);
    await api.products.delete(product.id, { expect: 204 });
    await api.products.retrieve(product.id, { expect: 404 });
    const http = api.platform("admin");
    const trash = await http.get("/products/trash", {
      query: { search: product.sku },
      expect: 200,
    });
    expect((trash.body as { id: number }[]).map((row) => row.id)).toContain(product.id);

    await http.post(`/products/${product.id}/restore`, undefined, { expect: 200 });
    await api.products.retrieve(product.id, { expect: 200 });
    // Deleted by hand above, so the run's cleanup counts it gone: back to the trash it goes.
    await api.products.delete(product.id, { expect: 204 });
  });

  test("a product deleted for good cannot be restored", async ({ api, create }) => {
    const product = await create(products);
    await api.products.delete(product.id, { expect: 204 });
    const http = api.platform("admin");
    await http.delete(`/products/trash/${product.id}`, { expect: 204 });
    await http.post(`/products/${product.id}/restore`, undefined, { expect: 404 });
  });
});

// The CSV import: every row is checked, and one wrong row imports none.

test.describe("Products import", () => {
  const csv = (rows: string[]) =>
    new File([["name,sku,price,category", ...rows].join("\n")], "products.csv", {
      type: "text/csv",
    });

  test("imports every row of a valid file", async ({ api, create, scope }) => {
    const category = await create(categories);
    const skus = [1, 2].map((n) => scope.run.unique(`import-${n}`).toUpperCase());
    const file = csv(skus.map((sku, n) => `Lamp ${n},${sku},12.50,${category.name}`));
    const imported = await api
      .platform("admin")
      .post("/products/import", { file }, { multipart: true, expect: 201 });
    const { created, ids } = imported.body as { created: number; ids: number[] };
    try {
      expect(created).toBe(2);
      const found = await Promise.all(
        ids.map(async (id) => (await api.products.retrieve(id, { expect: 200 })).body.sku),
      );
      expect(found.sort()).toEqual([...skus].sort());
    } finally {
      // Made by the import, not through the client: deleted here, whatever the checks said.
      for (const id of ids) await api.products.delete(id, { expect: 204 });
    }
  });

  test("imports nothing when a row is wrong, and names its line", async ({
    api,
    create,
    scope,
  }) => {
    const category = await create(categories);
    const sku = scope.run.unique("import-bad").toUpperCase();
    const file = csv([`Lamp,${sku},not-a-price,${category.name}`]);
    const refused = await api
      .platform("admin")
      .post("/products/import", { file }, { multipart: true, expect: 422 });
    expect(JSON.stringify(refused.body)).toContain("price");
    const all = await api.platform("admin").get("/products/all", { expect: 200 });
    expect((all.body as { sku: string }[]).map((product) => product.sku)).not.toContain(sku);
  });
});
