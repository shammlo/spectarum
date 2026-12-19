import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import { createSession, defineResource, fetchTransport, resolveConfig } from "../../src/index.js";
import { createRunContext } from "../../src/internal.js";
import {
  Category,
  CategoryCreate,
  config,
  Order,
  Product,
  ProductCreate,
} from "../resources/fixtures.js";

const categories = defineResource({
  platform: "admin",
  path: "/categories",
  list: true,
  retrieve: { response: Category },
  create: { body: CategoryCreate },
  update: true,
  patch: true,
  delete: true,
  sample: ({ unique }) => ({ name: unique("category") }),
});
const products = defineResource({
  platform: "admin",
  path: "/products",
  list: true,
  retrieve: { response: Product },
  create: { body: ProductCreate },
  update: true,
  patch: true,
  delete: true,
  dependsOn: { categoryId: categories },
  sample: ({ unique }) => ({ name: unique("lamp"), sku: unique().toUpperCase(), price: 49.9 }),
});
// An order needs a *published* product with stock: business logic a map cannot express.
const orders = defineResource({
  platform: "admin",
  path: "/orders",
  list: true,
  retrieve: { response: Order },
  create: true,
  delete: true,
  // No sample: the dependsOn function builds the whole payload.
  dependsOn: async ({ create, http }) => {
    const product = await create(products, { stock: 5 });
    await http("admin").post(`/products/${product.id}/publish`, undefined, { expect: 200 });
    return { items: [{ productId: product.id, quantity: 2 }] };
  },
});

function setup() {
  const app = createApp();
  const resolved = resolveConfig(config, {
    env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
  });
  const transport = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
  const run = createRunContext({ runId: "fn1", workerIndex: 0, seed: 5 });
  const session = createSession(resolved, { categories, products, orders }, { transport, run });
  const counts = () => [app.store.categories.size, app.store.products.size, app.store.orders.size];
  return { app, session, counts };
}

describe("dependsOn as a function", () => {
  it("runs business setup in code, and everything it creates is cleaned up newest first", async () => {
    const { app, session, counts } = setup();
    const before = counts();
    const test = session.test();

    const order = await test.create(orders);
    const productId = order.items[0]?.productId as number;
    expect(order).toMatchObject({ status: "pending", items: [{ quantity: 2 }] });
    expect(app.store.products.get(productId)).toMatchObject({ status: "published", stock: 5 });

    const report = await test.close();
    expect(report.results.map((r) => r.label.split(" ")[0])).toEqual([
      "orders",
      "products",
      "categories",
    ]);
    expect(report.ok).toBe(true);
    expect(counts()).toEqual(before);
  });

  it("lets fields passed by the test win over what the function returns", async () => {
    const { session } = setup();
    const test = session.test();
    const product = await test.create(products, { stock: 9 });
    await test.api
      .platform("admin")
      .post(`/products/${product.id}/publish`, undefined, { expect: 200 });

    const built = await test.build(orders, { items: [{ productId: product.id, quantity: 1 }] });
    expect(built.body).toEqual({ items: [{ productId: product.id, quantity: 1 }] });
    await test.close();
  });

  it("can pick existing records, and cleans up what was created before a failure", async () => {
    const { session, counts } = setup();
    const before = counts();
    const failing = defineResource({
      ...products,
      dependsOn: async ({ create, existing }) => {
        const category = await existing(categories, { where: { name: "Lighting" } });
        await create(products, { categoryId: category.id });
        throw new Error("business rule not met");
      },
    });
    const test = session.test();
    await expect(test.create(failing)).rejects.toThrow("business rule not met");
    const report = await test.close();
    expect(report.results.map((r) => r.label.split(" ")[0])).toEqual(["products"]);
    expect(counts()).toEqual(before);
  });

  it("is available to tests as existing()", async () => {
    const { session } = setup();
    const test = session.test();
    const lighting = await test.existing(categories, { where: { name: "lighting" } });
    expect(lighting.name).toBe("Lighting");
    expect(test.picks).toHaveLength(1);
    await test.close();
  });

  it("creates a dependency whose payload comes only from its dependsOn function", async () => {
    const { session, counts } = setup();
    const before = counts();
    const notes = defineResource({
      platform: "admin",
      path: "/orders/:orderId/notes",
      create: true,
      delete: true,
      dependsOn: { orderId: orders },
      sample: ({ unique }) => ({ text: unique("note") }),
    });
    const test = session.test();
    const note = await test.create(notes);
    expect(note).toMatchObject({ text: expect.stringMatching(/-note$/) });
    expect((await test.close()).ok).toBe(true);
    expect(counts()).toEqual(before);
  });
});
